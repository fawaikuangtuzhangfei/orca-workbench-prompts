# PromptKit · 提示词工具箱

在 Orca 右侧栏里搜索、整理和复制常用提示词。所有项目共用一个本地库。搜索优先显示标题匹配的条目，改写时可以保留原版。

![搜索性能时标题匹配优先，另存新提示词时可多选标签](assets/library.png)

**11 条精选提示词可直接复制，也能一键导入个人库。** 内容整理自数字生命卡兹克（@Khazix0918）在 X 的两篇分享，包含 10 条 Agent 工作方法和「100 倍性能挑战」。

## 安装

需要 Orca 桌面版 1.4.291 或以上。在 **Settings → Plugins** 搜索 **PromptKit**，确认发布者为 `fawaikuangtuzhangfei`，或打开 [Orca 社区插件页](https://orca.dev/plugins/fawaikuangtuzhangfei/orca-workbench-prompts)。也可以通过命令行安装。

```sh
orca plugin install fawaikuangtuzhangfei/orca-workbench-prompts@v1.5.0 --json
```

命令行会显示本次安装的权限和确认命令。确认执行方式为 `sandboxed-ui`、权限仅为 `storage:own`，再执行 Orca 返回的确认命令。安装后在右侧栏点书本图标打开 PromptKit。已有用户直接更新即可，插件标识保持不变。

## 找到提示词，改出自己的版本

- **按标题找**　搜「第一性原理」时，「第一性原理找根因」排在只在正文中提到这个词的条目前。标题完全匹配优先，然后是标题开头、标题其他位置、标签和正文。同等匹配时保留置顶和最近复制顺序。
- **另存一份**　点个人提示词的标题，打开预览右上角的「···」，选择「另存为新提示词」。正文和标签已填好，改个名字即可保存。副本默认不置顶，取消不会新增条目。
- **多选标签**　编辑时点标签输入框，候选按首页的自定义顺序排列。输入关键词后选中已有标签或点新建，支持方向键和回车。一次粘贴多个标签可用中文或英文逗号分隔。点已选标签可移除它。

## 让常用内容留在手边

![拖动置顶提示词排序，在标签面板中搜索和整理标签](assets/cover.png)

- **找标签**　点「更多」查看全部标签，输入名字就能查找。选中的标签会显示在顶栏。点「全部」恢复原来的排列，提示词搜索词会保留。
- **排标签**　点「更多」或标签栏右侧的排序图标，拖动左侧手柄，或点右侧箭头把标签移到最前。新标签排在末尾。
- **排置顶提示词**　置顶多条后，把鼠标移到标题左侧，拖动手柄即可调整位置。新置顶的提示词排在置顶区末尾。取消置顶后，这条提示词会按最近复制顺序回到普通列表。
- **用键盘排序**　按 Tab 聚焦手柄，按 ↑ ↓ 移动一位，Home / End 移到首尾。Esc 取消正在进行的拖动。

搜索期间暂时隐藏置顶拖动手柄。清空关键词后，列表恢复手排顺序。只按标签筛选时仍可拖动。假设置顶项依次是 A、B、C，筛选后只看到 A 和 C。把 C 拖到 A 前面，清除筛选后就会看到 C、B、A，B 仍在原来的位置。

## 精选提示词

![从精选列表一键导入，再用「卡兹克提示词」标签查看个人库中的条目](assets/curated.png)

首次使用，点首页的「全部 11 条」。已有个人提示词时，点顶栏的「精选」。

**全部导入**会把精选保存到当前用户的本地库，并自动选中「卡兹克提示词」标签。新条目还保留用途标签，例如「排查」或「性能」。点「全部」可以回到完整个人库。安装和升级不会自动添加条目。

如果你以前存过其中一条，标题和正文都相同时，只会补上缺少的来源标签。已有标签、置顶和个人内容都会保留。同名的改写版和内置版可以共存。全部入库后，按钮会变成「查看已导入」。以后删除了某条，重新导入即可补回。

- 点标题阅读全文，点右侧的复制图标直接复制正文。正文里不附加标题、署名或链接。
- 用 ↑ ↓ 在条目间移动，Home 和 End 跳到首尾，Tab 在标题和复制按钮间切换。按 Esc 返回原来的位置。
- 只想保存一条，点标题后选「存入我的库」。保存前可以修改正文和默认标签。直接复制或取消编辑都不会往个人库添加条目。

第 1 条是[卡兹克分享的 10 条 Agent 提示词](https://x.com/Khazix0918/status/2122268349707219333)中的短引文，第 2 至 10 条是对应主题的整理版。第 11 条整理自[100 倍优化思路](https://x.com/Khazix0918/status/2130126462825243134)。每条都保留了原帖链接，可在详情页点「复制出处」。引文归原作者所有。PromptKit 由社区独立开发。

## 个人模板

如果经常只改一个模块名，可以在自己的提示词里加入填空字段。

> 请检查 {{模块名}} 的这次改动，重点关注 {{风险点}}。按严重程度列出问题，并给出验证 {{模块名}} 的测试步骤。

同名字段只填一次。**填空**只替换本次复制的内容，**复制正文**会原样保留 `{{模块名}}` 等标记。选中正文中的文字再点「插入填空」，即可把它变成字段。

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

复制不会打乱当前列表。下次搜索或重新加载时，置顶项保持自定顺序，普通项按最近复制排序。若系统拒绝复制，面板会选中正文，此时按 Ctrl+C 或 ⌘+C。

## 本地数据

- 沙箱面板只使用自己的 JSON 存储，不访问项目、终端或聊天记录，不联网。只有你主动粘贴到标签框时，才会解析粘贴的文字。插件不会主动读取剪贴板或自动发送内容。备份和提示词为明文，请勿存放密钥。
- 在「导入提示词」中选择 UTF-8 JSON 文件或粘贴内容，检查新增数量后确认。首次恢复保留顺序和置顶。合并时标题与正文都相同的条目会跳过，同名但不同内容的条目会保留。
- 标签和置顶项的排列会自动保存在本机。JSON 备份保留正文、标签和置顶状态，不包含这两套本机排序偏好。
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

Search ranks titles ahead of tags and body text. Clear the search to drag pinned prompts again. A tag filter lets you reorder just the visible pins. Other prompts follow copy recency. Use **更多** to find and order tags. Both custom orders stay on this device and are excluded from JSON backups.

Open a saved prompt and choose **··· → 另存为新提示词** to edit a copy. The original stays intact. Search and select multiple tags in the editor or paste a comma-separated list.

A local, Chinese-language prompt library for Orca Desktop. Browse 11 prompts based on two posts by [@Khazix0918](https://x.com/Khazix0918), including one short quotation and ten adaptations. Copy one, customize a draft or choose **全部导入** to add the collection to your library. Exact title and body matches get the missing source tag. Personal edits stay intact. Each user chooses whether to import.

Search by title, text and tags. Fill repeated `{{fields}}` once. In search, Enter copies the original text and Shift+Enter opens the template. Ctrl/Cmd+Enter saves an edit or copies the filled preview. The sidebar requests only `storage:own`. No worker, terminal access, telemetry or automatic sending.

## Development

The panel runs as native ES modules. There is no build step or runtime dependency. `panel/model.js` handles data and template operations. `storage.js` validates and persists snapshots. `views.js` builds DOM nodes with text content. `app.js` handles navigation, editing and host events. The curated collection lives in `examples.js`.

From the plugin directory, run the Orca CLI checks.

```sh
orca plugin validate . --json
orca plugin inspect . --json
orca plugin test . --json
orca plugin check . --json
```

For UI tests, use Python 3.10+ in a virtual environment. The tests serve the real panel with synthetic data and simulated Orca storage. The smoke test also checks platform shortcuts and reads back copies in headless Chromium.

```sh
python -m pip install playwright==1.57.0
python -m playwright install chromium
python tests/panel_ui.py
python tests/editor_tags.py
python tests/macos_smoke.py
```

[MIT](LICENSE)
