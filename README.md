# LightMoni 应用商店

本仓库维护 LightMoni 商店的独立目录。中心成品自带签名快照，启动后从 [GitHub Releases](https://github.com/workhold/lightmoni-appstore/releases) 检查新修订。隔离环境可从同一页面下载 `catalog.bundle.json`，通过应用商店的「导入离线目录」使用。

## 上架应用和版本

1. 编辑 `catalog.json`，给新应用分配稳定 ID。声明标准 Compose 服务、表单、端口和项目内卷。镜像使用 OCI 摘要。已有复杂应用的部署配方由 LightMoni 提供，目录只登记它们已验证的镜像发布。
2. 发布新版时在该应用的 `releases` 尾部追加条目。填写允许直接升级的 `upgrade_from` 版本，并提升目录的 `revision`。已经发布的条目与配方是历史记录。
3. 运行 `npm ci` 和 `npm run validate`。校验覆盖目录格式、服务与镜像映射、参数绑定及 Compose 配置。提交 PR 时说明镜像支持架构、安装和升级验证结果。

合入 `main` 后，工作流发布 `catalog-<revision>` 和签名目录包。修复已发布版本时追加新的应用版本和目录修订。签名私钥由受保护的 GitHub Actions 凭据提供，`publisher.pem` 用于验证发行包。

目录协议见 [LightMoni SDD 247](https://github.com/workhold/lightmoni/blob/main/specs/247-appstore-catalog/contracts/appstore.md)。
