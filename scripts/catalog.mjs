import Ajv2020 from "ajv/dist/2020.js";
import { createPrivateKey, createPublicKey, sign } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const bundleLimit = 512 * 1024;
const sameKeys = (a, b) => a.length === b.length && a.every((key) => b.includes(key));
const unique = (values) => new Set(values).size === values.length;
const parse = (file) => JSON.parse(readFileSync(file, "utf8"));
const normalize = (value) => Array.isArray(value)
  ? value.map(normalize)
  : value && typeof value === "object"
    ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, normalize(value[key])]))
    : value;
const stable = (value) => JSON.stringify(normalize(value));

function validateManifest(catalog) {
  const validate = new Ajv2020({ allErrors: true }).compile(parse(new URL("../catalog.schema.json", import.meta.url)));
  if (!validate(catalog)) throw Error(JSON.stringify(validate.errors));
  if (!unique(catalog.apps.map((app) => app.id))) throw Error("Duplicate application ID");
  for (const app of catalog.apps) {
    const services = Object.keys(app.releases[0].images);
    const versions = app.releases.map((entry) => entry.version);
    if (services.length === 0 || services.length > 12 || !unique(versions))
      throw Error(`${app.id}: invalid services or duplicate versions`);
    for (const [index, entry] of app.releases.entries()) {
      if (!sameKeys(services, Object.keys(entry.images)) || entry.upgrade_from?.some((from) => versions.indexOf(from) >= index))
        throw Error(`${app.id} ${entry.version}: invalid service list or upgrade path`);
    }
    if (!app.recipe) continue;
    if (app.releases.some((entry) => Object.values(entry.images).some((image) => !image.includes("@sha256:"))))
      throw Error(`${app.id}: declarative releases require image digests`);
    const { parameters = [], ports } = app.recipe;
    const parametersByKey = new Set(parameters.map((parameter) => parameter.key));
    if (!sameKeys(services, Object.keys(app.recipe.services)) || parametersByKey.size !== parameters.length ||
        !unique(ports.map((port) => port.name)) || ports.some((port) => !Object.hasOwn(app.recipe.services, port.service)))
      throw Error(`${app.id}: invalid recipe parameters, services or ports`);
    for (const service of Object.values(app.recipe.services)) {
      if (!unique((service.volumes ?? []).map((volume) => volume.target)))
        throw Error(`${app.id}: duplicate volume target`);
      if (Object.values(service.environment ?? {}).some((value) => typeof value !== "string" && !parametersByKey.has(value.parameter)))
        throw Error(`${app.id}: undefined environment parameter`);
    }
  }
}

function validateHistory(previous, catalog) {
  if (stable(previous) === stable(catalog)) return;
  if (catalog.revision <= previous.revision) throw Error("Increase the catalog revision when changing the manifest");
  const candidates = new Map(catalog.apps.map((app) => [app.id, app]));
  for (const app of previous.apps) {
    const next = candidates.get(app.id);
    if (!next || stable(app.recipe) !== stable(next.recipe) ||
        app.releases.some((entry, index) => stable(entry) !== stable(next.releases[index])))
      throw Error(`${app.id}: released recipes and version entries are immutable`);
  }
}

function validateCompose(catalog) {
  const directory = mkdtempSync(join(tmpdir(), "lightmoni-appstore-"));
  const file = join(directory, "compose.json");
  try {
    for (const app of catalog.apps) {
      if (!app.recipe) continue;
      const volumes = {};
      const services = {};
      for (const [name, spec] of Object.entries(app.recipe.services)) {
        const storage = (spec.volumes ?? []).map(({name: source, target}) => {
          volumes[source] = {};
          return {type: "volume", source, target};
        });
        services[name] = {
          image: app.releases.at(-1).images[name],
          environment: Object.fromEntries(Object.entries(spec.environment ?? {}).map(([key, value]) =>
            [key, typeof value === "string" ? value.replaceAll("$", "$$") : "example"])),
          volumes: storage,
          ports: app.recipe.ports.filter((port) => port.service === name).map((port) => ({
            target: port.container_port,
            protocol: port.protocol,
          })),
        };
      }
      writeFileSync(file, JSON.stringify({ services, volumes }));
      execFileSync("docker", ["compose", "-f", file, "config", "--quiet"], { stdio: "pipe" });
    }
  } finally {
    rmSync(directory, { recursive: true });
  }
}

const [command, file = "catalog.json", option] = process.argv.slice(2);
const catalog = parse(file);
validateManifest(catalog);
if (command === "validate") {
  if (option) validateHistory(parse(option), catalog);
  validateCompose(catalog);
  console.log(`Catalog ${catalog.revision}: ${catalog.apps.length} applications validated`);
} else if (command === "pack") {
  const signingKey = createPrivateKey(process.env.APPSTORE_SIGNING_KEY || readFileSync(0, "utf8"));
  const publicKey = createPublicKey(signingKey).export({ type: "spki", format: "pem" });
  if (signingKey.asymmetricKeyType !== "ed25519" ||
      publicKey !== readFileSync(new URL("../publisher.pem", import.meta.url), "utf8"))
    throw Error("Wrong catalog publisher key");
  const bytes = Buffer.from(stable(catalog));
  const bundle = JSON.stringify({
    payload: bytes.toString("base64"),
    signature: sign(null, bytes, signingKey).toString("base64"),
  }) + "\n";
  if (Buffer.byteLength(bundle) > bundleLimit) throw Error("Catalog bundle exceeds 512 KiB");
  writeFileSync(option ?? "catalog.bundle.json", bundle);
  console.log(`Catalog ${catalog.revision} packaged`);
} else throw Error("Usage: catalog.mjs validate [current.json] [previous.json] | pack [current.json] [output.json]");
