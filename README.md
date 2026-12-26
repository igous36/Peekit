<div align="center">

<img src="src-tauri/icons/icon.png" alt="Peekit" width="128" height="128" />

# Peekit（画师本地图像浏览器 & 情绪板）

**为画师定制的本地全能桌面图像浏览器：时间轴浏览、情绪板、置顶参考小窗、画面自检、创作日历与离线 AI 搜索。**<br/>
Local-first image viewer, moodboard, reference overlay & portfolio exporter crafted for illustrators

[![release](https://img.shields.io/github/v/release/igous36/Peekit?include_prereleases&label=release&style=flat-square&color=blue)](../../releases)
[![downloads](https://img.shields.io/github/downloads/igous36/Peekit/total?label=downloads&style=flat-square&color=informational)](../../releases)
[![tauri](https://img.shields.io/badge/Tauri-2-24C8DB?style=flat-square)](https://tauri.app/)
[![platform](https://img.shields.io/badge/Platform-Windows%2010%2F11-008080?style=flat-square)](#下载与安装)
[![license](https://img.shields.io/badge/License-GPL--3.0-green?style=flat-square)](LICENSE)

[核心功能](#核心功能) · [常用快捷键](#常用快捷键) · [下载与安装](#下载与安装) · [技术栈与结构](#技术栈与目录结构) · [本地开发](#本地开发)

</div>

> [!NOTE]
> **100% 本地优先**：作品库与缩略图均保存在本机，遵循图片内嵌 **ICC 色彩配置**；可选 AI 搜索模型（SigLIP 2）也在本地离线运行，作品绝不上传云端。

## 核心功能

| 模块 | 核心亮点 |
| --- | --- |
| **时间轴与系列浏览** | 弹簧物理与惯性吸附、卡片原比例一致视觉分量；向下拉远看全系列、向上/滚轮丝滑进入深色全屏 |
| **情绪板（参考板）** | 拖起图像即放即建、贴边自动对齐与成组、右键紧凑排列/合并分组；内置便签、箭头、直线、四档画笔与吸色 |
| **置顶参考小窗** | 任意作品或整块情绪板弹出置顶叠在绘画软件上方；支持半透明调节、鼠标穿透、翻转、旋转、灰度与锁定 |
| **画面自检 & 前后对比** | 全视图一键水平翻转 / 灰度 / 模糊检查；支持与重绘版配对，同步缩放进行并排、分割线与叠加对比 |
| **评分、色彩筛选与命令面板** | 1–5 星评分、11 个预设色系与任意取色筛选、时间轴全局主色条、`Ctrl+K` 全局命令面板 |
| **创作日历 & 作品集导出** | 热力图、月度作品数、年度主色与连续创作天数；一键导出长图、网格、拼贴、PDF 作品集与原样情绪板 |
| **本地 AI 搜索（可选）** | 离线运行 SigLIP 2（仅 Windows，约 430 MB），支持 12 种语言自然语言搜图与**以图找相似** |
| **多作品库 & 多格式支持** | 支持 PNG / JPG / WebP / GIF 动图 / BMP / TIFF / SVG 及主流相机 **RAW**（DNG/CR2/CR3/NEF/ARW/RAF 等） |

<details>
<summary>点击展开各功能模块完整说明</summary>

### 时间轴浏览
- 跟手拖动，流畅的弹簧物理、惯性吸附和两端回弹。
- 向下拖动（或按 `↓`）拉远镜头，查看同系列的全部作品。
- 向上拖动或滚轮放大单幅作品，继续放大（或双击 / `F11`）进入深色背景全屏，滚轮以光标为中心缩放，可拖动平移。
- 卡片按作品原比例显示，竖幅、方幅、横幅视觉分量一致。

### 情绪板
- 按住图像将其拎起，放到已有情绪板上即加入，放到空白方格上即新建。
- 照片靠近时自动**贴边对齐**，相接的照片组成同个分组；可拖边缩放、滚轮原位放大、双击全屏，右键可将选区、分组或整块板**紧凑排列**，或合并多个分组。
- 支持便签、箭头、直线、画笔和局部橡皮擦，四档笔刷，撤销 / 重做（`Ctrl+Z` / `Ctrl+Y`），可从照片中取色。
- 拖动信息卡上的系列标签可整组加入；在系列视图中再向下一次，直接跳到当前作品所在的情绪板。

### 评分与筛选
- 一至五星评分（数字键 `1`–`5`），可按星级或颜色（11 个色系或任意自选色）筛选。
- 鼠标停在时间轴上可查看全部作品主色组成的色条。
- **`Ctrl+K` 命令面板**：搜索作品、作品集、情绪板和操作。

### 自检与参考小窗
- **水平翻转（`H`）、灰度（`G`）、模糊（`B`）**，常规视图、放大和全屏下均可使用。
- **前后对比**：将作品与另一幅（如重绘版）配对，支持并排、分割线和叠加三种方式，缩放同步。
- **置顶小窗**：将任意作品或情绪板叠在绘画软件上方；支持**半透明**（`Alt+滚轮` 调节）、**鼠标穿透**（`Alt+T` 恢复）、水平/垂直翻转、旋转、灰度、实际大小/适应窗口和锁定；右键可单独置顶单张图片或在浏览视图中定位。

### 创作日历、导出与 AI 搜索
- **创作日历**：热力图、每月作品数、年度色彩和最长连续天数，可导出为图片。
- **导出**：全部作品、筛选结果或任意系列可导出为**长图、网格、拼贴或 PDF 作品集**；情绪板按画布原样导出。
- **AI 搜索（可选）**：自然语言描述搜图（支持全部界面语言）与**以图找相似**，结果可直接筛选时间轴；在偏好设置中按需下载或删除本地 SigLIP 2 模型。

### 作品库与定制项
- 支持导入单图或整个文件夹（菜单/拖放），启动时或按 `F5` 自动重扫；同名 RAW + JPG 自动合并视为一件作品。
- 多作品集独立管理，支持新建、重命名、复制、删除，`Ctrl` / `Shift` 多选后右键合并；日期依次取自 EXIF、XMP 和文件修改时间，从旧到新排列。
- 浅色 / 深色 / 跟随系统外观，内置 12 种界面语言（简繁中文、英、日、韩、法、德、俄、西、意、葡、阿），遵循系统「减少动态效果」设置，支持自定义滚轮行为。
- **自动更新**：启动时检查 GitHub 新版本并在 `☰` 菜单提示，一键下载签名安装包并重启更新。
- 可作为 [Artikit](https://github.com/igous36/Artikit) 家族成员联动使用，在 Artikit 主页展示 Peekit 小组件，也可完全独立运行。

</details>

## 常用快捷键

| 快捷键 | 作用 |
| --- | --- |
| `↓` / 双击 / `F11` | 拉远查看系列 / 进出深色全屏 |
| `H` / `G` / `B` | 画面自检：水平翻转 / 灰度 / 模糊 |
| `1` – `5` | 给当前作品打 1–5 星评分 |
| `Ctrl + K` | 打开全局命令面板 |
| `Alt + 滚轮` / `Alt + T` | 调节参考小窗透明度 / 恢复鼠标穿透 |
| `Ctrl + Z` / `Ctrl + Y` | 情绪板撤销 / 重做 |
| `F5` | 重新扫描已导入文件夹 |

## 下载与安装

- **GitHub Releases**：[下载最新版](https://github.com/igous36/Peekit/releases)

支持 **Windows 10/11 64 位**，下载 `Peekit_<版本>_x64-setup.exe`（或 `.msi`）安装即可。

> [!TIP]
> 测试版标记为 `Pre-release` 发布在 [Releases](https://github.com/igous36/Peekit/releases) 页面；软件内置自动更新检查，可在偏好设置中按需关闭。

## 技术栈与目录结构

<details>
<summary>点击展开技术栈与源码目录</summary>

- **Tauri 2 (Rust) + Vite + 原生 TypeScript**：轻量桌面端与界面，不依赖重型 UI 框架和 3D 引擎
- **image / webp / kamadak-exif**：缩略图生成与 EXIF 日期读取
- **ort (ONNX Runtime)**：本地 SigLIP 2 模型推理
- **tauri-plugin-store / dialog / updater / global-shortcut**：存储、文件选择、签名更新、全局快捷键
- **Lucide**：界面图标

```text
src/engine        纯函数
src/view          DOM 视图
src/data          作品库模型、存储、导入、缩略图队列
src/ref           参考小窗
src/locales       界面翻译（12 种语言）
src-tauri/src     Rust：文件夹扫描、日期、缩略图、RAW 预览、参考窗口、AI 搜索
scripts           签名发布构建
```

作品库保存在应用数据目录（`app.peekit`）下的 `library.json`，缩略图缓存在应用缓存目录。

</details>

## 本地开发

<details>
<summary>点击展开开发、测试、性能检查与签名发布命令</summary>

### 环境要求
- Node.js 18+、Rust（stable）及 [Tauri 依赖](https://tauri.app/start/prerequisites/)（Windows：Microsoft C++ Build Tools 与 WebView2）

### 安装与运行
```bash
git clone https://github.com/igous36/Peekit.git
cd Peekit
npm install
npm run tauri dev
```
单独运行 `npm run dev` 会在浏览器中打开界面并载入内置示例数据，适合调整布局（导入功能仅桌面端可用）。

### 测试与性能检查
```bash
npm test                                          # 前端单元测试（Vitest）
cargo test --manifest-path src-tauri/Cargo.toml   # Rust 单元测试
```
设置环境变量 `PEEKIT_PERF=1` 启动应用，会自动执行约一分钟的拖动、甩动和缩放，在终端输出帧时间统计后退出；`PEEKIT_PERF=board` 对 200、1,000、2,500 张照片的情绪板做同样测试。两者都不会改动已保存的作品库。

### 构建与签名发布
```bash
npm run tauri build   # 生成安装包（Windows 为 MSI / NSIS），不带更新签名
npm run release       # 签名构建，并生成 src-tauri/target/release/bundle/latest.json
```
更新签名私钥不在仓库中（默认 `~/.tauri/peekit-updater.key`，公钥在 `src-tauri/tauri.conf.json`）。私钥丢失后已安装的版本将无法更新，请妥善备份。

将 NSIS 安装包、MSI 和 `latest.json` 上传到 GitHub Release 并设为最新版，应用读取 `releases/latest/download/latest.json`。同一份 `latest.json` 也要上传到 `beta` Release（`gh release upload beta latest.json --clobber`），测试版会优先检查 `releases/download/beta/latest.json`。

发布前可用旧版本设置 `PEEKIT_UPDATE_PROBE=download` 启动：检查、下载并校验更新，逐步输出到终端但不安装（`check` 仅检查，`install` 直接安装）。

</details>

## 反馈与许可证

- 问题反馈与建议：[GitHub Issues](https://github.com/igous36/Peekit/issues)
- 本项目基于 **GNU General Public License v3.0** 发布，详见 [LICENSE](LICENSE)。