# PromptKit · 提示词工具箱

在 Orca 右侧栏里搜索、整理和复制常用提示词。所有项目共用一个本地库。复制后由你选择粘贴到哪个对话。

![PromptKit 精选示例和填空预览](assets/cover.png)

## 安装

需要 Orca 桌面版 1.4.291 或以上。在 **Settings → Plugins** 搜索 **PromptKit**，确认发布者为 `fawaikuangtuzhangfei`，或打开 [Orca 社区插件页](https://orca.dev/plugins/fawaikuangtuzhangfei/orca-workbench-prompts)。也可以通过命令行安装。

```sh
orca plugin install fawaikuangtuzhangfei/orca-workbench-prompts@v1.1.0 --json
```

命令行会显示本次安装的权限和确认命令。确认执行方式为 `sandboxed-ui`、权限仅为 `storage:own`，再执行 Orca 返回的确认命令。安装后在右侧栏点书本图标打开 PromptKit。已有用户直接更新即可，插件标识保持不变。

## 试一次填空

在首页点「100 倍性能挑战」，或从右上角 **··· → 浏览示例** 选择任一模板。点「填入示例值」只会填补空白字段。检查预览后点「复制结果」。想保留模板，点「存为模板」再保存。也可以自己写一条。

> 请检查 {{模块名}} 的这次改动，重点关注 {{风险点}}。按严重程度列出问题，并给出验证 {{模块名}} 的测试步骤。

同名字段只填一次。**填空**只替换本次复制的内容，**复制正文**会原样保留 `{{模块名}}` 等标记。选中正文中的文字再点「插入填空」，即可把它变成字段。

12 条示例中，「追踪调用链」是插件自带示例。其余 11 条根据数字生命卡兹克（@Khazix0918）在 X 分享的 [Agent 工作方法](https://x.com/Khazix0918/status/2122268349707219333) 和 [100 倍优化思路](https://x.com/Khazix0918/status/2130126462825243134) 重新编写，加入了字段和场景。点「复制出处」可获得原帖链接。

## 常用操作

![PromptKit 的摘要与紧凑视图](assets/views.png)

| 操作 | 用法 |
| --- | --- |
| 搜索 | 在列表里按 `/`，用空格分隔关键词，匹配标题、正文和标签 |
| 紧凑视图 | 点搜索框右侧的列表按钮，隐藏摘要。命中正文时仍会显示匹配片段 |
| 快速复制 | 在搜索框用 ↑ ↓ 选择，Enter 复制，Shift+Enter 打开可填空的模板 |
| 查看全文 | 点标题或正文摘要，Esc 返回 |
| 整理 | 用逗号分隔标签。点图钉置顶，点铅笔编辑或删除，删除后可立即撤销 |
| 保存 | Ctrl+Enter 或 ⌘+Enter。在填空页用相同快捷键复制结果 |
| 备份 | 右上角 ··· → 导出 JSON 备份。换设备或卸载前请先备份 |

复制不会打乱当前列表。下次搜索或重新加载时，置顶项排在前面，同组按最近复制顺序排列。若系统拒绝复制，面板会选中正文，此时按 Ctrl+C 或 ⌘+C。

## 本地数据

- 沙箱面板只使用自己的 JSON 存储。不访问项目、终端或聊天记录，不联网，不读取剪贴板，不自动粘贴或发送。备份和提示词为明文，请勿存放密钥。
- 在「导入提示词」中选择 UTF-8 JSON 文件或粘贴内容，检查新增数量后确认。首次恢复保留顺序和置顶。合并时标题与正文都相同的条目会跳过，同名但不同内容的条目会保留。
- 当前库容量为 1 MiB，按紧凑 JSON 的 UTF-8 字节数计算。多个窗口可以共享更新，请避免在两个窗口同时保存同一条。
- 可以把下面的内容保存为 JSON 文件试用。每个 id 为唯一正整数，nextId 大于最大的 id。也兼容缺少 version 和 tags 的旧格式。

```json
{
  "version": 1,
  "nextId": 2,
  "items": [
    {
      "id": 1,
      "title": "检查测试覆盖",
      "body": "请为 {{函数}} 列出遗漏的边界条件，并给出最小测试用例。",
      "pinned": true,
      "tags": ["测试"]
    }
  ]
}
```

## English

A local, Chinese-language prompt library for Orca Desktop. Search across titles, text and tags, preview prompts and fill repeated `{{fields}}` once. Use Enter in search to copy raw text, Shift+Enter to fill a template, and Ctrl/Cmd+Enter to save or copy a filled preview. JSON export and import are available from the top-right menu. This community plugin runs in a sandboxed sidebar with only `storage:own`. No worker, terminal access, telemetry or automatic sending.

## Development

From the plugin directory, run the Orca checks. The optional UI suite uses Python 3.10+ with Playwright and its Chromium browser installed. It serves the real panel in an isolated fixture with synthetic data and a mock clipboard.

```sh
orca plugin validate . --json
orca plugin inspect . --json
orca plugin test . --json
orca plugin check . --json
python tests/panel_ui.py
python tests/macos_smoke.py
```

[MIT](LICENSE)
