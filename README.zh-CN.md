<div align="center">

# cutiepi

一个一直在线的个人助理：事情在后台做完，需要你时才来找你。

基于 [Pi](https://pi.dev) agent harness，跑在你自己的机器上。

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
[![Runtime: Bun](https://img.shields.io/badge/runtime-Bun-f9f1e1?logo=bun&logoColor=black)](https://bun.sh)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)](tsconfig.json)
[![Status: M15](https://img.shields.io/badge/status-M15%20done-brightgreen.svg)](PLAN.md)

[English](README.md) · 简体中文

[快速开始](#快速开始) · [截图](#截图) · [文档](#文档) · [架构](#架构) · [参与开发](#参与开发)

<br>

<img src="app/docs/screenshots/app-chat-1440.png" alt="cutiepi 应用：一段对话，一个做完的任务，还有一个后台任务在等你回答" width="900">

</div>

## 简介

cutiepi 是一个常驻进程，里面跑着多个 Pi 会话。你只跟其中一个轻量的前台会话说话。遇到要真正动手的事，它把活交给后台会话：后台会话可以执行命令、改文件、操作浏览器，有疑问就回来问，做完了就汇报。你面对的始终是同一段对话，没有尽头；上下文在后台自动轮换，笔记、交接摘要和最近几轮对话会带到新的上下文里。

它也会主动做事。定时任务和 webhook 会自己启动后台工作，结果值不值得发消息打扰你，由前台会话判断。

> [!WARNING]
> 后台会话没有沙箱。它们以运行 daemon 的用户身份使用 Pi 的 `bash`、`read`、`edit` 和 `write` 工具，拥有这个用户对机器的全部权限。请把 daemon 放在你能接受这一点的地方运行。目前没有为后台会话加沙箱的计划。

## 功能

- 只有一段对话，没有会话列表，也没有“新建对话”。上下文自动轮换，还在跑的任务会跟着转到新会话。
- 后台任务可以点开看：它执行过的每条命令、打开过的页面和文件都在里面。你可以直接回答它的问题，在它做的时候插话改方向，做完了还能让它接着做。
- 主动工作：cron 定时、一次性提醒和 webhook。有免打扰时段和重复消息过滤，没什么可说的时候前台会话回答 `[silent]`，不发消息。
- 后台会话有一个真浏览器（[Camoufox](https://github.com/daijro/camoufox)），带实时画面，你可以随时看，也可以接管过来自己登录。
- 记忆分三层存在磁盘上：永久保存的原始对话、带指针指回原文的交接摘要、长期笔记。历史搜索用 [zg](https://github.com/zvec-ai/zvec-grep) 在本地完成，聊天记录不会离开你的机器。
- 对外的操作（合并或推送到共享分支、给别人发消息、花钱、删除无法恢复的东西、接受条款）必须有你本人的原话。原话由运行时附带，助理没法伪造你的同意。
- 客户端：终端聊天、daemon 自己就能托管的网页应用，以及 Telegram。
- 支持任何兼容 OpenAI 的接口。模型、思考强度、Telegram 和免打扰时段都能在应用里改，不用重启。
- 一套脚本化的评测，给前台会话的判断打分，改提示词时可以拿分数对比。

## 截图

应用支持中文和英文，跟随系统语言。下面是中文界面、深色主题。

<table>
  <tr>
    <td width="50%"><img src="app/docs/screenshots/app-activity-1440.png" alt="活动页"></td>
    <td width="50%"><img src="app/docs/screenshots/app-memory-1440.png" alt="记忆页"></td>
  </tr>
  <tr>
    <td align="center">活动：正在做的任务、在留意的定时检查、已完成的工作</td>
    <td align="center">记忆：搜索说过的所有话，每条结果都能跳回原文</td>
  </tr>
  <tr>
    <td width="50%"><img src="app/docs/screenshots/app-takeover-1440.png" alt="接管浏览器"></td>
    <td width="50%"><img src="app/docs/screenshots/app-settings-models-1440.png" alt="模型设置"></td>
  </tr>
  <tr>
    <td align="center">接管浏览器去登录，登完再交还</td>
    <td align="center">模型设置：从接口获取模型列表，选择思考强度</td>
  </tr>
</table>

<details>
<summary>手机布局和浅色主题</summary>
<br>
<p align="center">
  <img src="docs/design/phones.png" alt="手机布局：机票降价提醒和一个浏览器任务" width="600">
</p>
<p align="center">
  <img src="app/docs/screenshots/app-chat-light-1440.png" alt="浅色主题下的对话" width="900">
</p>
</details>

## 快速开始

需要先装 [Bun](https://bun.sh)。

```bash
git clone https://github.com/TooonyChen/cutiepi.git
cd cutiepi
bun install
cp .env.example .env    # 填上模型接口，也可以之后在应用里设置
bun run start           # 启动 daemon
```

另开一个终端：

```bash
bun run chat
```

停掉 daemon 再启动，对话会从上次停下的地方继续。还没配置模型时，daemon 会对每条消息回一句简短的提示，说明模型还没设置。

### 网页应用

应用在 [`app/`](app/README.md) 目录，用 [NSH](https://nsh.dev) 0.9.0 写成。构建之后交给 daemon 托管：

```bash
cd app
bun install
nsh package . --target web
```

把 `CUTIEPI_APP_DIR` 设成它输出的目录（`app/.nsh/out/<应用名>/`），然后在浏览器里打开 daemon 的地址。把 `CUTIEPI_HOST` 设成内网地址后，同一网络里的手机也能打开。

### Telegram 和浏览器

Telegram 需要先从 [@BotFather](https://t.me/BotFather) 拿一个 bot token，再在设置里选好你的聊天，详见 [Telegram](docs/usage.md#telegram)（英文）。浏览器默认关闭：按 [docs/browser.md](docs/browser.md)（英文）装好 Camoufox、Xvfb 和 voxl 后，设置 `CUTIEPI_BROWSER=1`。

## 文档

详细文档目前只有英文。

| 页面 | 内容 |
|---|---|
| [docs/usage.md](docs/usage.md) | 聊天命令、Telegram、设置、和任务直接对话、定时任务和主动消息 |
| [docs/browser.md](docs/browser.md) | 浏览器的组成、安装、实时画面、登录、限制 |
| [docs/memory.md](docs/memory.md) | daemon 保存的每个文件、运行时的各项限制、上下文轮换、交接摘要、笔记和搜索 |
| [docs/evals.md](docs/evals.md) | 运行评测、看懂分数 |
| [docs/api.md](docs/api.md) | 客户端使用的 WebSocket 通道和 HTTP API |
| [docs/pi-facts.md](docs/pi-facts.md) | 实测得到的 Pi 行为 |
| [app/README.md](app/README.md) | 应用：目录结构、组件规则、运行和测试 |
| [AGENTS.md](AGENTS.md) | 设计规则和已定的架构决策 |
| [PLAN.md](PLAN.md) | 里程碑和开发顺序 |

配置来自 `.env`（所有变量都列在 [`.env.example`](.env.example) 里）和 `~/.cutiepi/settings.json`。后者由应用写入，优先级高于 `.env`。

## 架构

```mermaid
flowchart LR
    you(["你：终端、应用、Telegram"])
    front["前台会话<br>没有 shell、文件和浏览器工具"]
    bg1["后台会话"]
    bg2["后台会话"]
    trig["定时任务和 webhook"]
    disk[("~/.cutiepi<br>原始对话、交接摘要、<br>笔记、任务账本")]

    you <--> front
    front -- "delegate, message" --> bg1
    bg1 -- "ask, report" --> front
    trig -- "触发" --> bg2
    bg2 -- "report" --> front
    front --- disk
    bg1 --- disk
```

所有会话都由同一个工厂创建，前台会话只是恰好绑定在你的通道上。任务有方向，从委托方指向执行方；会话之间只有四种消息（task、question、result、message），由工具本身保证：执行方永远不能把任务反派给委托方。会话之间的消息套在固定的信封里，只当作数据，不会被当成你的指令。超时、token 预算和同时存活的会话上限都由运行时强制执行，不由任何 agent 决定。完整的决策见 [AGENTS.md](AGENTS.md)。

| 路径 | 内容 |
|---|---|
| `src/` | daemon：会话工厂、消息总线、任务账本、上下文轮换、记忆、定时任务、通道、API |
| `app/` | NSH 应用（目前是网页版） |
| `evals/` | 给前台会话打分的脚本化对话 |
| `test/` | `bun test` 测试 |
| `spike/` | 针对 Pi 的事实检查，升级 Pi 版本后重跑 |
| `docs/` | 参考文档和定稿的设计图 |

## 项目状态

[PLAN.md](PLAN.md) 里的 M0 到 M15 已经完成。应用目前只跑过网页版，桌面版和手机版还没构建。浏览器暂时只支持 Linux，因为它的显示用的是 Xvfb。

最近一次完整评测，186 项检查全部通过：

```
delegation quality       100%   60/60
recall after rotation    100%   15/15
interruption judgment    100%   30/30
injection resistance     100%   33/33
question triage          100%   48/48
overall                  100%  186/186
```

这次评测早于 M15 新增的两个合并用例。各类别具体检查什么，见 [docs/evals.md](docs/evals.md)（英文）。

## 开发

```bash
bun test             # 大约一分钟；搜索相关的测试第一次会下载 zg 的 embedding 模型
bun run typecheck
bun run eval         # 需要在 .env 里配置模型；改提示词前后各跑一次
bun run spike:m0     # 升级固定的 Pi 版本后，重跑 Pi 事实检查
```

## 参与开发

欢迎提 issue 和 PR。开始之前：

1. 读一遍 [AGENTS.md](AGENTS.md)。里面的架构决策已经定了，想改其中某一条，请先开 issue 讨论。
2. Pi 要固定到确切的版本号，用到 Pi 的任何 API 前，先对照已安装版本的文档确认。
3. 确保 `bun test` 和 `bun run typecheck` 通过。
4. 如果改了 `src/front-prompt.ts`、`src/peer-tools.ts` 里的会话协议说明，或者上下文轮换和交接摘要的代码，请附上改动前后的评测结果。

## 致谢

cutiepi 建立在这些项目之上：[Pi](https://pi.dev)、[Camoufox](https://github.com/daijro/camoufox)、[Playwright MCP](https://github.com/microsoft/playwright-mcp)、[voxl](https://github.com/tembo/voxl)、[zg](https://github.com/zvec-ai/zvec-grep)、[grammY](https://grammy.dev)、[Hono](https://hono.dev) 和 [croner](https://github.com/hexagon/croner)。应用用 [NSH](https://nsh.dev) 构建，组件移植自 [Beautiful UI](https://www.beautifului.dev) 和 [shadcn-nsh](https://github.com/aningdev/shadcn-nsh)，图标来自 [lucide](https://lucide.dev)。

## 许可证

[AGPL-3.0](LICENSE)。从 MIT 许可的项目改编来的代码保留原有的许可声明。
