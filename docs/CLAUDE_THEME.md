# 紫色 Clawd · MetaX Purple

这部分已经作用于当前机器上的**原版 Claude Code 2.1.322**。使用其原生 custom theme 机制：Clawd 的身体、背景、输入边框、品牌强调色和 shimmer 高光变为沐曦紫。它与 MXPilot 网页中的原创星形吉祥物是两套形象。

![真实终端主题预览](purple-claude.png)

## 本机状态

- 主题文件：`/root/.claude/themes/metax-purple.json`
- 原生主题选择：`custom:metax-purple`
- 当前版本选择保存于 `/root/.claude/settings.json` 的 `theme` 字段。实测应使用这个位置；只修改旧的 `.claude.json` 不能证明主题已启用。
- 通过原生 `/theme` 菜单选择后，又启动了新的 Claude Code 进程，确认选择已持久化。
- 实际捕获的 Clawd 色值从 `#d77757` 变为 `#b79af7`，输入边框为 `#9570d9`。

没有修改 Claude Code 可执行文件；模型、工具和权限模式沿用已有配置。截图里的模型名称来自该机器已有的 Claude Code 配置，不能视为 GPT-6.1 已经连通。MXPilot 的迁移规划仍指定 Codex / GPT-6.1。

验证仅启动终端并操作原生主题菜单，没有提交模型对话。记录见 [claude-theme-validation.json](claude-theme-validation.json)。

## 在本地电脑查看

下载后双击 [purple-claude.html](purple-claude.html) 即可离线查看，不需要 SSH、网页后端或联网。可切换原版 / 紫色、下载 JSON。它是实际终端启动画面的静态回放，不是浏览器内的远程交互终端。

现有网页服务也提供 `/terminal.html`，入口位于「环境与设置 → 查看终端形象」。

## 在自己的 Claude Code 中安装

当前机器可直接运行 `python claude_purple.py`，进入已启用紫色主题的原版 Claude Code。入口会为当前子进程启用彩色显示，避免终端设置了 `NO_COLOR` 导致看不到主题；不会改变全局环境变量。

有 Python 3.10+ 时，从解压后的项目目录运行：

```bash
python scripts/claude_theme.py install --activate
```

关闭已有 Claude Code 会话并重新启动。如果没有自动选中，输入 `/theme`，选择 **MetaX Purple · 沐曦紫**。仅安装文件而保持当前主题可去掉 `--activate`。

Windows 也可直接将 `themes/metax-purple.json` 放到 `%USERPROFILE%\.claude\themes\metax-purple.json`，然后通过 `/theme` 选择。macOS/Linux 对应 `~/.claude/themes/metax-purple.json`。

脚本会保存之前的主题选择；恢复时保留之后修改的其他设置：

```bash
python scripts/claude_theme.py restore
```

使用自定义 `CLAUDE_CONFIG_DIR` 时，将 JSON 放入对应的 `themes` 目录，再通过 `/theme` 选择。脚本会检测该环境变量并提示，不猜测自定义配置存储路径。

## 验证与来源

后端与主题脚本共 25 项测试通过。主题另通过原生 PTY 捕获、离线/在线浏览器、原版对比、下载、移动端与无溢出检查，见 [theme-browser-validation.json](theme-browser-validation.json)。

原生主题 JSON 的机制依据 [Claude Code 官方文档](https://code.claude.com/docs/en/terminal-config#create-a-custom-theme)。`clawd_body`、`clawd_background` 是本机 2.1.322 可识别并已实际验证的颜色项；以后升级仍应复查，而非仅依据配置文件存在判断成功。

开发者可重新捕获并生成预览（POSIX 环境，开发依赖包含 pyte）：

```bash
python scripts/capture_claude_theme.py runtime/claude-original-native.ansi --theme dark
python scripts/capture_claude_theme.py runtime/claude-purple-native.ansi
python scripts/build_theme_preview.py
python tests/theme_browser_check.py
```

捕获脚本不自动确认首次信任对话；须先在自己的项目目录正常启动过 Claude Code。没有启动主画面或未出现预期色值时，预览生成会失败，不生成冒充实测的画面。
