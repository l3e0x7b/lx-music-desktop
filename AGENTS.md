# AGENTS.md

## Project Overview

- 项目名称：LX Music（洛雪音乐助手）桌面版，本仓库 `l3e0x7b/lx-music-desktop` 是上游 `lyswhut/lx-music-desktop` 的 fork（分支 `opencode/feat`，当前特性：mbz 作品集搜索）。
- 项目用途：给予桌面听歌用户的跨平台（Windows 7+ / macOS / Linux）Electron 音乐软件。它不做音源托管：从用户选择的"音乐源"（User API 脚本）获取搜索结果与音频链接，提供在线搜索、歌单与排行榜、本地音乐库、歌词显示（含独立桌面歌词窗口）、下载、多设备数据同步、开放 API 等功能。

## Tech Stack

- Language/Framework：TypeScript 5.9.3（主进程与 `src/common` 共享代码的类型检查）+ JavaScript（Vue 3 单文件组件，部分使用 Pug 模板 + Less 样式）；Vue `~3.3.13`、Vue Router `~4.5.1`；Electron `^43.8.13`；构建使用 webpack `5.106.2`（4 个独立 target）+ electron-builder `^26.18.0`。
- Package Manager：npm（`package-lock.json`），`engines` 要求 Node `>= 22`、npm `>= 8.5.2`。
- 存储：`better-sqlite3` `^13.2.0`（SQLite，主进程 worker 线程，WAL）+ JSON 配置文件（`src/main/utils/store.ts`）。状态管理无 Pinia/Vuex，为手写 `ref/reactive` 单例 store 模块（`src/renderer/store/`）。i18n 为自定义引擎（`src/lang/i18n.ts`），**非 vue-i18n**。
- Key Dependencies：`comlink ~4.3.1`（主进程 ↔ DB worker）、`ws ^8.23.1` + `message2call ^0.1.3`（同步服务 RPC）、`undici ^7.30.2`（HTTP/下载）、`crypto-js ^4.2.0`、`needle github:lyswhut/needle`（同步服务的 HTTP 客户端）、`music-metadata ^13.0.2`、`font-list`、`electron-log ^5.4.4`、`bufferutil` / `utf-8-validate`。
- 技术栈发生变化时，应同步更新本节，确保与实际项目一致。

## Common Commands

- Install：`npm install`（`postinstall` 为 `node build-config/postinstall.js`，经 `build-config/deps.js` 的 `copyLib` 从 `node_modules/better-sqlite3/prebuilds/` 复制预编译绑定，不再执行 `electron-builder install-app-deps`）。fork 的代理加速别名：`npm run up`（`npm i` 走本地代理，仅在对应环境可用）。
- Development：`npm run dev`（`build-config/runner-dev.js`：并行启动 2 个 webpack-dev-server——主窗口 9080、歌词窗口 9081——以及 main / renderer-scripts 的 watch；主进程改动后自动 `treeKill` 重启 Electron，参数 `--inspect=5858`）。
- Build：`npm run build`（`build-config/pack.js` 并行跑 4 个 prod target：`main`→`dist/main.js`、`renderer`→`dist/renderer.js`、`renderer-lyric`→`dist/lyric.html`、`renderer-scripts`→`dist/user-api-preload.js`）；单 target 可用 `npm run build:main` / `build:renderer` / `build:renderer-lyric` / `build:renderer-scripts`；主题数据 `npm run build:theme`（`src/common/theme/createThemes.js` → `src/common/theme/index.json`）。
- Package：`npm run pack:win:7z:x64`（`node build-config/build-pack.js target=win arch=x64 type=green`），产物 `lx-music-desktop-v{version}-mbz-win_x64-green.7z`（`{version}` 跟随上游，当前 `2.12.7`）。`pack:win:7z` 同此；`npm run pack` 会同时构建 `pack:win:setup:x64`，其余 `pack:win:7z:x64` 之外的目标（nsis/portable/win7_*/linux/mac）仅保留上游脚本，本分支不构建、不验证。渲染进程 prod 构建（`build-config/renderer/webpack.config.prod.js`）要求工作区干净（`BUILD_WIN7` 时跳过）；发版 `npm run publish` 走 `publish/index.js`（CI 使用）。
- Single Test：**本项目没有自动化测试**（无 `test` script、无 vitest/jest 等测试框架、无 test/spec 目录）。单文件验证替代：`npx tsc --noEmit -p src/<target>/tsconfig.json` + `npm run lint`。
- Full Test：**同上，无全量测试命令**。CI（`.github/workflows/build-test.yml`，PR→dev）仅执行 `npm ci` → `npm run lint` → `npm run build`。改动后的替代验证：`npm run lint`、相关 tsconfig 的 `tsc --noEmit`、（涉及构建/打包/运行时）`npm run build` 或 `npm run pack:win:7z:x64` + 启动冒烟。
- Type Check：`npx tsc --noEmit -p src/main/tsconfig.json`、`src/renderer/tsconfig.json`、`src/renderer-lyric/tsconfig.json`、`src/lang/tsconfig.json`（当前均通过）。**`src/common/tsconfig.json` 有 1 个上游既有错误**：`src/common/utils/request_node16.ts(209,5): error TS2353`（`maxRedirections` 不在 undici 类型定义中），非本次改动引入，不要误报为回归，但也不要新增错误。
- Lint：`npm run lint`（`eslint --ext .ts,.js,.vue -f node_modules/eslint-formatter-friendly src`）；`npm run lint:fix` 自动修复。ESLint 另通过 `eslint-webpack-plugin` 在每次 webpack 构建中运行（4 个 target 均接入）。
- 开发环境：`.vscode/settings.json` 配置 i18n-ally（`zh-cn` 为源语言），路径别名见 `jsconfig.json`（`@main/@renderer/@common/@static/@lyric`），Vue codeActions 关闭；项目不使用 Prettier（无配置文件）。
- 开发、测试、构建等命令发生变化时，应同步更新本节。

## Development Constraints

- **IPC 通道规范**：新通道先加进 `src/common/ipcNames.ts` 的命名空间表（`common`、`player`、`dislike`、`winMain`、`winLyric`、`hotKey` 等，运行时自动加模块前缀，如 `winMain_quit`），再在目标模块注册 handler（`ipcMain.handle`/`ipcMain.on`），渲染端统一走 `src/renderer/utils/ipc.ts` 封装。**禁止硬编码通道字符串**。
- **列表/播放列表变更必须经主进程**：渲染进程只持有 `allMusicList` Map 缓存，数据变更走主进程 IPC（`player_*` / `winMain_*`），并保持 `registerListAction()`（`src/renderer/store/list/listManage/rendererListManage.ts`）的镜像订阅，以维持多窗口一致。
- **i18n 四语同步**：新增/修改 key 必须同时更新 `src/lang/zh-cn.json`、`zh-tw.json`、`en-us.json`、`ko-kr.json`；`keyof Message` 为四语言 key 的交集，漏任一语言会导致 tsc 报错；运行时回退到 `zh-cn`。
- **数据库变更**：修改 `dbService`（`tables.ts` 的 DDL + `migrate.ts` + 各模块 service）时必须递增 `DB_VERSION`（`tables.ts:231`，当前 `'2'`）并在 `migrate.ts` 写迁移逻辑；不得跳过版本号直接改表。
- **主题**：新增 CSS 变量/token 需同步 `src/common/theme/createThemes.js` 与生成的 `index.json`（`npm run build:theme`），并核对 `src/main/utils/index.ts` 的主题解析逻辑；用户主题存于 `<lxDataPath>/theme_images`。
- **User API 执行环境**：`src/main/modules/userApi/` 的隐藏窗口固定为 `sandbox: false`、`contextIsolation: true`、`nodeIntegration: false`，通过 preload 的 `contextBridge` 暴露受限的 `lx.request/send/on`；资源/请求转发由 `requestKey` 队列关联。修改时不得放宽隔离边界；原生模块必须在 webpack 中设为 external，不得被打包进 bundle。
- **原生绑定**：win 常规构建使用 `better-sqlite3` npm prebuilds；linux 与 win7（Electron 22）路径使用 `build-config/lib/` 中上游保留的二进制。**不得修改 `build-config/lib/` 中的二进制**；需要更新时参考 `build-config/lib-update.js`。`build-config/deps.js` 的 `beforePack` 会临时将 `node_modules/better-sqlite3/binding.gyp` 重命名为 `.bak`，打包结束由 `afterPack` 还原。
- **依赖与版本约束**：升级依赖前先确认，并遵守 `.ncurc.js` 的 `reject` 清单（electron、vue、vue-router、comlink、undici、webpack、eslint 等固定版本，不要随 `npm-check-updates` 升级）；依赖变更需同步 `package.json` 与 `package-lock.json`。
- **fork 交付约定**（仅适用于本仓库）：版本号跟随上游 master（当前 `2.12.7`）；仅构建 win 绿色版 `lx-music-desktop-v{version}-mbz-win_x64-green.7z`；`build-config/build-pack.js` 的 `publish` 指向 `l3e0x7b/lx-music-desktop`，产物命名带 `-mbz-` 标识；以上 fork 改动在合并上游时属于需保护的本地改动。
- **与上游同步**：直接 `git merge origin/master`（保留历史，不 rebase），同步后将分支发布到 `origin/opencode/feat`。mbz 本地改动集中在 `build-config/build-pack.js`、`src/common/types/music.d.ts`、`src/lang/*`、mbz store/组件/列表与设置页；`src/renderer/utils/musicSdk/kg/musicSearch.js` 的 Grp 归并段与上游有重叠（冲突时取本地 `grpList` 实现，其语义已覆盖上游去重修复）。每次合并后执行复核清单：
  1. 核对 fork 改动未被覆盖：`build-pack.js` 的 owner `l3e0x7b` 与 `-mbz-` green 命名；`src/lang/*` 的 mbz keys 四语齐全（含 `ko-kr.json`）；`music.d.ts` 的 mbz 字段。
  2. 清理废弃产物：上游若弃用 native 二进制，删除 `build-config/lib/` 中对应的 `.node` 孤儿文件（如 qrc_decode 已纯 JS 化）。
  3. 依赖与版本：`npm install`（postinstall 复制 better-sqlite3 prebuilds），确认 `package.json` version 已随上游提升，并更新本文件「Project Overview / Common Commands」中的版本描述。
  4. 校验：`npm run lint`、相关 tsconfig 的 `tsc --noEmit`、手动构建 win 绿色版（`npm run pack:win:7z:x64`）验证产物名 `lx-music-desktop-v{新版本}-mbz-win_x64-green.7z`。
- **禁止事项**：不得改动 `build-config/lib/` 二进制；不得硬编码 IPC 通道；不得删除 `.gitignore` 中的本地文档约定；不得为了减少报错放宽 ESLint 规则或绕过类型检查；不得在未确认时执行发布/打包上传（`publish*`）。
- **权限边界**：安装新依赖、改动 `package.json`/lockfile、修改 CI 工作流、执行 git commit/push/reset/merge（含与上游同步）前必须获得用户确认。
- 新增约束应基于实际项目需求，避免泛化或不必要的规则；及时清理过时、重复或相互冲突的约束。

## Architecture Boundaries

### 顶层目录

```
build-config/       webpack 构建、打包、发布脚本（Node.js）；lib/ 为上游保留的 linux/win32 专用 better_sqlite3 二进制
dist/               webpack 产物（gitignored；package.json "main": ./dist/main.js）
build/              electron-builder 产物（gitignored）
src/
  main/             Electron 主进程：应用生命周期、IPC、DB worker、User API 窗口、同步服务、开放 API、主题解析、托盘/菜单/快捷键
  renderer/         主窗口 Vue 3 渲染进程（播放器、搜索、列表、设置等 UI）
  renderer-lyric/   桌面歌词独立 Vue 应用（对应独立窗口）
  common/           主/渲染/歌词进程共享代码（IPC 名称与封装、常量、默认设置、类型、主题、工具）
  lang/             i18n 词典（四语 JSON）与自定义 i18n 引擎
  static/           静态资源（任务栏/托盘图片等）
publish/            版本管理与发布脚本（npm run publish），githubToken.js 等敏感文件已 gitignore
resources/          打包资源（图标、license 等）；licenses/ 许可文本；doc/ 文档图片资源
PLAN.md/REVIEW.md   本地开发文档（已 gitignore），PLAN.md 记录 mbz 计划、REVIEW.md 归档 mbz Review 记录
```

- 构建配置 `build-config/`：`main/`、`renderer/`、`renderer-lyric/`、`renderer-scripts/` 四个 target，`webpack-merge` 组合 base/dev/prod；`pack.js` 并行编译，`runner-dev.js` 开发启动，`build-pack.js` electron-builder 配置，`deps.js` 原生绑定复制，`postinstall.js` 安装后钩子，`lib-update.js` 更新预编译绑定。

### 进程与窗口

- 入口：生产 `src/main/index.ts` → `dist/main.js`；开发 `src/main/index-dev.ts`（devtools + Vue devtools）。
- 启动流程（`src/main/index.ts`、`src/main/app.ts`）：`initGlobalData()` → 单实例锁 → 环境参数 → data path（支持 portable 模式）→ deeplink `lxmusic://` → `app.whenReady` 后 `initAppSetting()`（初始化 DB worker、设置、主题、旧数据迁移）→ `registerModules()`（`src/main/modules/index.ts`，注册顺序：`userApi → commonRenderers → winMain → hotKey → tray → appMenu → winLyric`）→ 发射 `app_inited`。
- 全局对象：`global.lx` 提供 `event_app`/`event_list`/`event_dislike` 事件总线、`appSetting`、`worker.dbService`、`hotKey`、`theme`、`player_status`；另有 `global.lxDataPath`（如 `%APPDATA%/lx-music-desktop/LxDatas`）。渲染进程暴露 `window.lx`、`window.app_event`、`window.key_event`。
- 窗口：主窗口（无边框、禁用缩放，加载 `src/renderer`，dev 为 `localhost:9080`）；桌面歌词窗口（透明、置顶、跳过任务栏，独立 Vue 应用 `src/renderer-lyric`，dev 为 `localhost:9081/lyric.html`）；User API 窗口（隐藏的 Isolated 窗口，执行用户音乐源脚本）。
- **渲染进程不得直接访问数据库、文件系统或 Node 原生模块**：所有数据读写通过主进程 IPC；`src/common` 不得依赖 `main`/`renderer` 实现；跨模块共享通过 `global.lx` 事件总线、`@common` 类型/常量与 IPC。模块别名：`@main/*`、`@renderer/*`、`@common/*`、`@static/*`、`@lyric/*`（见 `jsconfig.json` 与各 `tsconfig.json`）。

### IPC 与进程间通信

- 通道注册表：`src/common/ipcNames.ts`（嵌套命名空间，自动加前缀）；主进程侧封装 `src/common/mainIpc.ts`（`mainOn/mainHandle/mainSend` 等，handler 接收 `{ event, params }`）；渲染侧封装 `src/common/rendererIpc.ts`（`rendererInvoke/rendererSend/rendererOn`）；渲染层统一门面 `src/renderer/utils/ipc.ts`（封装设置/主题/歌词/下载/同步/窗口控制等全部 IPC 调用）。
- 注册位置（仅在模块初始化时一次性注册）：主窗口 hub `src/main/modules/winMain/rendererEvent/index.ts`（common/list/dislike、app、hotKey、lyric 解码、userApi、sync、data、music、download、soundEffect、openAPI）；`src/main/modules/commonRenderers/*/rendererEvent.ts`（公共/list/dislike，多窗口共享）；`src/main/modules/winLyric/rendererEvent.ts`（歌词窗口）。
- 主进程 → 渲染进程推送：各窗口模块提供 `sendEvent(name, params)`（`mainSend`）；内部事件转推由 `commonRenderers/*/winRendererEvent.ts` 订阅 `event_app/event_list/event_dislike` 后广播；配置变化通过 `winMain_on_config_change` 推送（`src/main/modules/winMain/rendererEvent/app.ts:144`）。
- 进程信使：主进程 ↔ DB worker 使用 **Comlink** over `node:worker_threads`（`src/main/worker/utils/index.ts`）；主窗口 ↔ 歌词窗口使用 **MessageChannelMain** 端口移交（`src/main/modules/winLyric/rendererEvent.ts`），之后两渲染端直连；同步服务 ↔ 外部设备使用 **message2call** RPC over 加密 WebSocket；主进程 ↔ User API 窗口使用普通 IPC（`userApi_*` 通道，`requestKey` 关联请求/响应，20s 超时）。

### 数据库（better-sqlite3，worker 线程）

- 位置 `<lxDataPath>/lx.data.db`（WAL 模式），原生绑定在 webpack 中 external。表定义在 `src/main/worker/dbService/tables.ts`：`db_info`、`my_list`、`my_list_music_info`（含 order index）、`music_info_other_source`、`lyric`、`music_url`、`download_list`、`dislike_list`；当前 `DB_VERSION = '2'`。
- 迁移：`dbService/migrate.ts` 基于 `db_info` 的 `version` 字段门控；校验：`verifyDB.ts` 比对 DDL，失败时 `src/main/app.ts` 将旧库备份为 `lx.data.db.<timestamp>.bak` 并重建。
- 访问模式：`dbService/modules/*/index.ts`（服务 API + 内存缓存）、`dbHelper.ts`（prepared statements + transaction）、`statements.ts`（SQL 构造）；业务层不直接写 SQL。

### 音乐源（User API）

- 在线搜索/取 URL 逻辑实现为用户脚本（自定义源），在隐藏的 API 窗口中执行（`src/main/modules/userApi/`，`sandbox: false` + `contextIsolation: true`，`nodeIntegration: false`）。
- 预加载脚本 `src/main/modules/userApi/renderer/preload.js` 通过 contextBridge 暴露 `lx.request/lx.send/lx.on`（含 http/crypto/buffer/zlib 等）给用户脚本；支持内置 API 列表、gzip 存储、JSDoc 头解析（`@name/@version`）。内置官方平台源名为 kw/kg/tx/wy/mg/bd 等（均以 User API 脚本形式实现）。

### 同步服务（`src/main/modules/sync/`）

- 服务器 + 客户端双角色，支持局域网/公网多设备同步。HTTP 鉴权（6 位码，约 3 分钟轮换）+ AES/RSA；WebSocket + message2call；payload 超过 1024 字符自动 gzip（同步工具 `utils.ts` / `server/utils/tools.ts`）。默认端口 `23332`（`src/common/defaultSetting.ts:144` 的 `sync.server.port`；`server.ts` 中的 9527 只是未传参时的兜底，实际不生效）。
- 特性：`list` 与 `dislike`（各版本 1）；list 同步支持 6 种合并/覆盖模式（含基于快照的三方合并，见 `sync.ts` 的 `merge_local_remote`/`merge_remote_local` 等分支）。
- 运行时数据文件（位于同步数据目录，不提交仓库）：`sync/server/devices.json`（设备信息）、`sync/client/syncAuthKey.json`（客户端密钥）、`sync/server/list/snapshot/`（快照）。
- 状态推送主窗口：`src/main/modules/winMain/rendererEvent/sync.ts` 的 `sendServerStatus/sendClientStatus`。

### 开放 API（`src/main/modules/openApi/`）

- 本地 HTTP 服务（默认端口 `23330`，见 `defaultSetting.ts:149`）：`GET /status`、`/lyric`、`/lyric-all`、`/subscribe-player-status`（SSE 流）；控制接口 `/play`、`/pause`、`/skip-next`、`/skip-prev`、`/seek`、`/collect`、`/uncollect`、`/volume`、`/mute`。控制通过 `sendTaskbarButtonClick` 合成任务栏按钮点击事件转发到渲染进程（`src/main/modules/openApi/index.ts`）。

### 主题系统

- 内置主题：`src/common/theme/index.json` 由 `src/common/theme/createThemes.js` 生成（`npm run build:theme`）；CSS 变量（`--color-primary` 等 300+）由渲染进程注入 `<style>`。用户主题存于 `<lxDataPath>/theme_images`；自动/明暗跟随由 `theme.id` + 系统主题决定。
- 应用与解析：渲染进程 `src/renderer/store/utils.ts`（`applyTheme`/`buildThemeColors`）；主进程 `src/main/utils/index.ts` 解析有效主题并改写背景图 URL（`getAllThemes` 自 212 行起，`getTheme` 主体约在 245-287 行）。

### 播放器与音频图（`src/renderer/plugins/player/`）

- 单 `HTMLAudioElement` + Web Audio 图：`analyser → 10 段 biquad EQ（freqs: 31,62,125,250,500,1000,2000,4000,8000,16000）→ （可选 AudioWorklet 变调）→ 卷积混响 / convolverSource → compressor → PannerNode → gain → destination`。EQ 预设/卷积"filter" wav 位于 `src/renderer/assets/medias/filters/`。
- 播放逻辑在 `store/player/` + `core/useApp/usePlayer/`：URL 获取、源切换、超时/重试、会话恢复；播放状态镜像到主进程，驱动托盘/任务栏/开放 API/歌词窗口。
- 歌词引擎：共享的 `src/common/utils/lyric-font-player`（`font-player.js`/`line-player.js`/`index.js`），渲染层 `src/renderer/core/lyric.ts`（243 行）自行计算逐字。

### i18n（`src/lang/`）

- 自定义引擎，非 vue-i18n：`src/lang/i18n.ts`（91 行；`createI18n()`、`useI18n()`、`$t`、`fillMessage` 插值 `{key}`，回退 `zh-cn`）。词典为平面 JSON key：`zh-cn.json`、`zh-tw.json`、`en-us.json`、`ko-kr.json`；语言元数据 `languages.json`。类型由四语言 key 交集定义（`src/lang/index.ts`）。

### qrc_decode 与原生模块

- qrc_decode（QRC 歌词解密）在 v2.12.x 已改为纯 JS 实现（`src/renderer/utils/musicSdk/tx/qrcDecode.js`，252 行），native 模块与主进程 IPC 解码器（`winMain/rendererEvent/{kw,tx}_decodeLyric.ts`）已删除；Search 页歌词解析、tx/kw 歌词获取全部走渲染进程纯 JS 路径。**不要重新引入 native 解码器**。
- better-sqlite3 绑定复制路径：`build-config/deps.js` 的 `copyLib`（由 `postinstall.js`/`build-before-pack.js`/`runner-dev.js` 调用）；win 构建走 `node_modules/better-sqlite3/prebuilds/<platform>-<arch>.node`，linux 或 win7 走 `build-config/lib/better_sqlite3_<platform>-<arch>.node`。`build-config/lib/` 现有 5 个二进制：`linux-arm`、`linux-arm64`、`linux-x64`、`win32-ia32`、`win32-x64`。

### 多窗口/渲染子应用

- `src/renderer-lyric/`：独立 Vue 入口（`main.ts`）、模板 `index.html`（webpack 输出为 `dist/lyric.html`）、端口桥 `core/mainWindowChannel.ts`（MessagePort）、字体级歌词播放器；设置通过 `getSetting` IPC 获取。
- `src/renderer-loader/` 不存在；各渲染端以独立 webpack target 构建（main / renderer / renderer-lyric / renderer-scripts）。
- mbz 特性落点：`src/renderer/store/search/mbz/{action,state,index}.ts`、`src/renderer/utils/musicBrainz/{index,cache}.ts`、`src/renderer/views/Search/MusicListMbz/{index.vue,useList.ts}`、`src/common/types/music.d.ts`（mbz 字段）、`OnlineList/*`、`DownloadModal.vue`、`ListAddModal.vue`、`SearchInput.vue`、`SettingOther.vue`、`tx/musicSearch.js`、`kg/musicSearch.js`（含 Grp 归并）及四语 `src/lang/*.json`；合并上游时优先保护这些改动。
- 项目架构、目录结构或模块职责发生变化时，应同步更新本节。

## Development Guidelines

- 优先复用现有组件、工具函数和业务逻辑（如需新增，应先确认现有封装中确实没有）。
- 遵循项目现有代码风格和命名规范：2 空格缩进、LF 换行、`.editorconfig` 的 final newline / 去尾随空格；ESLint（standard + standard-with-typescript 为主，`comma-dangle: always-multiline`、`space-before-function-paren: never`、`prefer-const: off`、`eqeqeq: off`、`no-var: error` 等；Vue 用 `plugin:vue/vue3-recommended` + pug）规则不要随意放宽；不引入 Prettier。
- 优先采用最小化修改，避免无关重构；不改动与任务无关的文件、格式或依赖锁。
- 不引入不必要的依赖；确需新增时先获得确认，并检查 `.ncurc.js` 版本约束、`package-lock.json` 与构建配置是否同步更新。
- 保持代码简单、清晰、可维护；跨进程/跨窗口通信用现有 IPC 封装与类型定义。
- 尽可能使用明确的类型定义，避免绕过类型检查：共享类型放 `src/common/types/`（或对应 `d.ts`），不要用 `any` 规避类型错误，不要用 `@ts-ignore`/放宽 tsconfig 或 eslint 规则来"通过"检查。
- 发现 AI 在开发过程中重复犯错时，应评估是否需要将相关经验沉淀为长期有效的开发规范：优先写进本文件对应小节（必要时同步修改代码结构）。
- 复核清单：`.ncurc.js` 版本约束、四语 keys、mbz 特性清单与版本描述是否与改动一致。

## Security Constraints

- 不得将密钥、Token、密码等敏感信息提交到代码仓库：`publish/utils/githubToken.js`（已 `.gitignore`）、同步服务运行时的 `sync/client/syncAuthKey.json` 与 `sync/server/devices.json`（及 snapshot 数据）、`<lxDataPath>` 下的用户设置/数据库/日志均不得入库；CI 发布凭据来自 GitHub Actions secrets。
- 不得擅自覆盖用户未提交的代码修改：编辑前先 `git status`/`git diff` 确认工作区状态；不要回滚或格式化用户未提交的改动；打包前工作区需干净（renderer prod 构建会检查）。
- 不得擅自执行破坏性数据库操作：不要手工删除/改写用户 `<lxDataPath>/lx.data.db`（`verifyDB` 失败时 `app.ts` 会自动备份 `.bak` 并重建）；测试数据使用独立数据目录；不要在产品代码里执行 `DROP`/无条件重写表。
- 未经确认不得执行 Git commit、push、reset、rebase 或与上游的 merge；不得执行 `publish*`/打包上传类命令（`npm run publish`、`publish:win:*` 等），除非用户明确要求并确认目标。
- 不削弱安全隔离：保持 User API 窗口的 `contextIsolation: true`、preload 暴露面最小化；不要把外部输入直接拼入 SQL（走 `statements.ts`/prepared statements）；不得在渲染进程引入 Node 集成。
- `PLAN.md`、`REVIEW.md` 已在 `.gitignore`，属于本地开发文档，不要提交；`.env` 等被忽略文件同理。

## Completion Criteria

- 改动后必须运行相关测试和检查命令。本项目无自动化测试，最低要求：`npm run lint` + 相关 tsconfig 的 `npx tsc --noEmit`（`src/main`、`src/renderer`、`src/renderer-lyric`、`src/lang`；`src/common` 仅允许既有的 `request_node16.ts` TS2353 错误）。涉及构建配置/打包/运行时时，再执行 `npm run build` 或 `npm run pack:win:7z:x64` 并验证产物；纯文档改动可注明无需运行测试。
- 测试未通过不得宣称完成；若因环境（如无网络、无 Electron 显示环境）无法执行某项，需明确说明未执行原因，不得伪造结果。
- 检查是否引入无关修改或破坏现有功能；用 `git diff` 复核改动范围，确认工作区没有意外产物（`dist/`、`build/`、未跟踪文件等）。
- 遇到重大需求歧义或架构决策（依赖替换、核心框架/构建链改动、目录重构、协议/数据结构破坏性变更）时，停下来向用户确认。
- 涉及技术栈、架构、开发命令或规范变化时，应同步更新 AGENTS.md 中的相关内容（含版本号、命令、目录职责、依赖清单、mbz 特性落点）。
- 最终说明修改内容、涉及文件、测试/检查结果（逐条命令与退出状态，含既有已知问题说明）及遗留问题。
