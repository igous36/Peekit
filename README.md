# Peekit

[![license](https://img.shields.io/badge/license-GPL--3.0-green)](LICENSE)
[![tauri](https://img.shields.io/badge/tauri-2-blue)](https://tauri.app/)
[![release](https://img.shields.io/github/v/release/igous36/Peekit?label=release&color=orange)](../../releases)
[![platform](https://img.shields.io/badge/platform-Windows-lightgrey)](#下载与安装)

> 给画师自己看作品用的桌面插画浏览器。

Peekit 是一款面向画师的**本地作品浏览器**。左右拖动沿时间轴翻看自己的画，被拖走的画作沉到磨砂玻璃后面；向下拖动拉远镜头，同系列的作品从上下浮现。情绪板、评分筛选、画师自检、创作日历、参考小窗、作品集导出都集中在一处，回顾、整理、对照、展示一站完成。

作品库与缩略图均保存在本地；AI 搜索模型在本机运行，作品不会上传。

## 功能特性

### 时间轴浏览

- 1:1 跟手拖动，带弹簧物理、惯性吸附和两端回弹；最多三幅画留在玻璃前，其余沉到玻璃后，玻璃砖随之让开再合拢。
- 向下拖动（或按 ↓）拉远镜头，查看同系列的全部作品。
- 向上拖动或滚轮放大单幅作品，继续放大（或双击 / F11）进入深色背景全屏，滚轮以光标为中心缩放，可拖动平移。
- 卡片按作品原比例显示，竖幅、方幅、横幅视觉分量一致。

### 情绪板

- 按住中间的画作将其拎起，玻璃砖铺满窗口：放到已有情绪板上即加入，放到空砖上即新建，放到中间两块砖上可命名新板或选择已有板。
- 照片靠近时自动**贴边对齐**，相接的照片组成带轮廓、光晕和阴影色的分组；可拖边缩放、滚轮原位放大、双击全屏，右键可将选区、分组或整块板**紧凑排列**，或合并多个分组。
- 支持便签、箭头、直线、画笔和局部橡皮擦，四档笔刷，撤销 / 重做（Ctrl+Z / Ctrl+Y），可从照片中取色。
- 拖动信息卡上的系列标签可整组加入；在系列视图中再向下一次，直接跳到当前作品所在的情绪板。

### 评分与筛选

- 一至五星评分（数字键 1–5），可按星级或颜色（11 个色系或任意自选色）筛选。
- 鼠标停在时间轴上可查看全部作品主色组成的色条。
- **Ctrl+K 命令面板**：搜索作品、作品集、情绪板和操作。

### 画师自检

- **水平翻转（H）、灰度（G）、模糊（B）**，普通视图、放大和全屏下均可使用。
- **前后对比**：将作品与另一幅（如重绘版）配对，支持并排、分割线和叠加三种方式，缩放同步。

### 参考小窗

- 将任意作品或情绪板弹出为**置顶小窗**，叠在绘画软件上方。
- 支持**半透明**（Alt+滚轮调节）、**鼠标穿透**（Alt+T 恢复）、水平 / 垂直翻转、旋转、灰度、实际大小 / 适应窗口和锁定。
- 右键可单独置顶某张图，或在浏览视图中定位该作品。

### 创作日历

- 每年一页：画画日热力图、每月作品数、年度色彩和最长连续天数。
- 可导出为图片。

### 导出

- 全部作品、筛选结果或任意系列可导出为**长图、网格、拼贴或 PDF 作品集**。
- 情绪板按画布原样导出。

### AI 搜索（可选模块）

- 用自己的话描述画面即可搜索，支持全部界面语言；也可**以图找相似**，从舞台或情绪板中发起。
- 结果可直接筛选时间轴。
- 模型为 SigLIP 2，在本机运行（仅 Windows，约 430 MB），在偏好设置中下载或删除。

### 作品库

- 导入图片文件或整个文件夹（菜单或拖放）；文件夹会被记住，启动时或按 F5 重新扫描。
- 支持 **PNG / JPG / WebP / GIF（动图）/ BMP / TIFF / SVG** 及相机 **RAW**（DNG、CR2、CR3、NEF、ARW、RAF、ORF、RW2、PEF 等，读取内嵌预览；同名 RAW + JPG 视为一件作品）。
- 多个作品集可分别管理与切换，支持新建、重命名、复制、删除；Ctrl / Shift 多选后右键可合并。
- 日期依次取自 EXIF、XMP 和文件修改时间，作品从旧到新排列。
- 可重命名系列、在系列间移动作品、为作品设置自定义标题（保留原文件名）；从文件夹导入的作品自动按文件夹名分组。
- 缩略图遵循图片内嵌的 **ICC 色彩配置**。

### 定制项

- 浅色 / 深色 / 跟随系统外观；12 种界面语言（简体中文、繁体中文、英语、日语、阿拉伯语、法语、俄语、西班牙语、德语、意大利语、韩语、葡萄牙语），默认跟随系统。
- 滚轮可改为切换作品而非缩放，可设置是否用滚轮进出全屏，可降低透明度（默认跟随系统）。
- 遵循系统的**减少动态效果**设置。
- **自动更新**：启动时检查 GitHub 新版本并在 ☰ 菜单上提示，一键下载签名安装包并重启到新版；可在偏好设置中关闭检查。
- 可作为 [Artikit](https://github.com/igous36/artikit) 的独立应用使用，在 Artikit 主页显示 Peekit 小组件。

## 下载与安装

- **GitHub Releases**：[下载最新版](https://github.com/igous36/Peekit/releases/latest)

Windows 10/11 64 位，下载 `Peekit_<版本>_x64-setup.exe`（或 `.msi`）安装即可。测试版发布在 [Releases](https://github.com/igous36/Peekit/releases) 页面，标记为 Pre-release。

## 技术栈

- **Tauri 2 (Rust) + Vite + 原生 TypeScript**：桌面端与界面，不使用 UI 框架和 3D 引擎
- **image / webp / kamadak-exif**：缩略图生成与 EXIF 日期读取
- **ort (ONNX Runtime)**：本地 SigLIP 2 模型推理
- **tauri-plugin-store / dialog / updater / global-shortcut**：存储、文件选择、签名更新、全局快捷键
- **Lucide**：界面图标

## 本地开发

### 环境要求

- Node.js 18 或更高版本
- Rust（stable）及对应平台的 [Tauri 依赖](https://tauri.app/start/prerequisites/)（Windows：Microsoft C++ Build Tools 与 WebView2）

### 安装与运行

```bash
git clone https://github.com/igous36/Peekit.git
cd Peekit
npm install
npm run tauri dev
```

单独运行 `npm run dev` 会在浏览器中打开界面并载入内置示例数据，适合调整布局（导入功能仅桌面端可用）。

### 测试

```bash
npm test                                          # 前端单元测试（Vitest）
cargo test --manifest-path src-tauri/Cargo.toml   # Rust 单元测试
```

### 性能自检

设置环境变量 `PEEKIT_PERF=1` 启动应用，会自动执行约一分钟的拖动、甩动和缩放，在终端输出帧时间统计后退出；`PEEKIT_PERF=board` 对 200、1,000、2,500 张照片的情绪板做同样测试。两者都不会改动已保存的作品库。

### 构建与发布

```bash
npm run tauri build   # 生成安装包（Windows 为 MSI / NSIS），不带更新签名
npm run release       # 签名构建，并生成 src-tauri/target/release/bundle/latest.json
```

更新签名私钥不在仓库中（默认 `~/.tauri/peekit-updater.key`，公钥在 `src-tauri/tauri.conf.json`）。私钥丢失后已安装的版本将无法更新，请妥善备份。

将 NSIS 安装包、MSI 和 `latest.json` 上传到 GitHub Release 并设为最新版，应用读取 `releases/latest/download/latest.json`。同一份 `latest.json` 也要上传到 `beta` Release（`gh release upload beta latest.json --clobber`），测试版（如 `0.2.0-beta.2`）会优先检查 `releases/download/beta/latest.json`。

发布前可用旧版本设置 `PEEKIT_UPDATE_PROBE=download` 启动：检查、下载并校验更新，逐步输出到终端但不安装（`check` 仅检查，`install` 直接安装）。

## 目录结构

```
src/engine        纯函数：弹簧、手势、布局映射、玻璃避让
src/view          DOM 视图，节点创建一次后复用
src/data          作品库模型、存储、导入、缩略图队列
src/ref           参考小窗
src/locales       界面翻译（中英文在 i18n.ts）
src-tauri/src     Rust：文件夹扫描、日期、缩略图、RAW 预览、参考窗口、AI 搜索
scripts           签名发布构建
```

作品库保存在应用数据目录（`app.peekit`）下的 `library.json`，缩略图缓存在应用缓存目录。

## 反馈与支持

- [GitHub Issues](https://github.com/igous36/Peekit/issues)

## 许可证

本项目基于 **GNU General Public License v3.0** 发布，详见 [LICENSE](LICENSE)。
