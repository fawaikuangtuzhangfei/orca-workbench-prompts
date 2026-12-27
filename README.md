# PromptKit · 提示词工具箱

[Open in Orca / 社区安装](https://orca.dev/plugins/fawaikuangtuzhangfei/orca-workbench-prompts) · [English guide](#english) · [反馈 / Feedback](https://github.com/fawaikuangtuzhangfei/orca-workbench-prompts/issues/new)

Search your local prompt library, fill in a template and copy the result. Keep nine favorites a shortcut away in the Orca sidebar.

在 Orca 侧栏搜索提示词，填空后预览，确认再复制。给常用提示词分配固定编号，切换项目后照样能用。面板打开时跟随 Orca 的界面语言，中文环境显示简体中文，其他环境显示英文。个人内容始终保持原样。

![搜索代码评审模板，填空并复制结果。Search, fill and copy a review prompt.](assets/demo.gif)

**11 条精选提示词可直接复制，也能一键导入个人库。** 内容整理自数字生命卡兹克（@Khazix0918）在 X 的两篇分享，包含 10 条 Agent 工作方法和「100 倍性能挑战」。

## 安装

需要 Orca 桌面版 1.4.291 或以上。在 **Settings → Plugins** 搜索 **PromptKit**，确认发布者为 `fawaikuangtuzhangfei`，或打开 [Orca 社区插件页](https://orca.dev/plugins/fawaikuangtuzhangfei/orca-workbench-prompts)。也可以通过命令行安装。

```sh
orca plugin install fawaikuangtuzhangfei/orca-workbench-prompts@v1.7.0 --json
```

命令行会显示本次安装的权限和确认命令。确认执行方式为 `sandboxed-ui`、权限仅为 `storage:own`，再执行 Orca 返回的确认命令。安装后在右侧栏点书本图标打开 PromptKit。已有用户直接更新即可，插件标识保持不变。

## 快速调用

在个人库里，点搜索框旁的**闪电**，或按 Windows / Linux 的 `Alt+Q`、Mac 的 `⌥Q`。即使列表按标签筛选，快速调用仍会搜索整个个人库。

1. 输入关键词，用 ↑ ↓ 选中结果。按 Enter 复制普通提示词，遇到模板会先打开填空页。
2. 点提示词右侧的键盘图标或编号，选一个位置。也可以在搜索框按 Tab 再按 Enter 设置。已有其他提示词占用时，会先问你是否替换。
3. 回到列表就能看到已绑定的编号。按 `Alt+1` 到 `Alt+9`，Mac 用 `⌥1` 到 `⌥9`。移除一个快捷键，其他编号保持不变。

从快捷窗口或编号打开模板，点「复制并返回」会回到之前的搜索结果和标签。复制失败时可以留在填写页手动复制。想连续改几次值，可以从主搜索或列表的「填空」进入，复制后继续填写。

快捷键只在 PromptKit 列表或快速调用窗口获得焦点时生效。编辑、填空和其他应用中的输入不会触发它们。若系统占用了组合键，可用鼠标点闪电再点提示词。

![固定编号与快捷调用。Quick access keeps shortcuts independent of pin order.](assets/library.png)

## 找到提示词，改出自己的版本

- **按标题找**　搜「第一性原理」时，「第一性原理找根因」排在只在正文中提到这个词的条目前。标题完全匹配优先，然后是标题开头、标题其他位置、标签和正文。同等匹配时保留置顶和最近复制顺序。
- **另存一份**　点个人提示词的标题，打开预览右上角的「···」，选择「另存为新提示词」。正文和标签已填好，改个名字即可保存。副本默认不置顶，取消不会新增条目。
- **多选标签**　编辑时点标签输入框，候选按首页的自定义顺序排列。输入关键词后选中已有标签或点新建，支持方向键和回车。一次粘贴多个标签可用中文或英文逗号分隔。点已选标签可移除它。

## 让常用内容留在手边

- **找标签**　点「更多」查看全部标签，输入名字就能查找。选中的标签会显示在顶栏。点「全部」恢复原来的排列，提示词搜索词会保留。
- **排标签**　点「更多」或标签栏右侧的排序图标，拖动左侧手柄，或点右侧箭头把标签移到最前。新标签排在末尾。
- **排置顶提示词**　置顶多条后，把鼠标移到标题左侧，拖动手柄即可调整位置。新置顶的提示词排在置顶区末尾。取消置顶后，这条提示词会按最近复制顺序回到普通列表。
- **用键盘排序**　按 Tab 聚焦手柄，按 ↑ ↓ 移动一位，Home / End 移到首尾。Esc 取消正在进行的拖动。

搜索期间暂时隐藏置顶拖动手柄。清空关键词后，列表恢复手排顺序。只按标签筛选时仍可拖动。假设置顶项依次是 A、B、C，筛选后只看到 A 和 C。把 C 拖到 A 前面，清除筛选后就会看到 C、B、A，B 仍在原来的位置。

## 精选提示词

![从精选列表一键导入，再用「卡兹克提示词」标签查看个人库中的条目](assets/curated.png)

首次使用，点首页的「全部 11 条」。已有个人提示词时，点顶栏的「精选」。英文界面提供同一组主题的英文整理版。导入仅处理当前语言的版本，中文和英文可以同时保存在个人库。

**全部导入**会把精选保存到当前用户的本地库，并自动选中「卡兹克提示词」标签。新条目还保留用途标签，例如「排查」或「性能」。点「全部」可以回到完整个人库。安装和升级不会自动添加条目。

如果你以前存过其中一条，标题和正文都相同时，只会补上缺少的来源标签。已有标签、置顶和个人内容都会保留。同名的改写版和内置版可以共存。全部入库后，按钮会变成「查看已导入」。以后删除了某条，重新导入即可补回。

- 点标题阅读全文，点右侧的复制图标直接复制正文。正文里不附加标题、署名或链接。
- 用 ↑ ↓ 在条目间移动，Home 和 End 跳到首尾，Tab 在标题和复制按钮间切换。按 Esc 返回原来的位置。
- 只想保存一条，点标题后选「存入我的库」。保存前可以修改正文和默认标签。直接复制或取消编辑都不会往个人库添加条目。

第 1 条是[卡兹克分享的 10 条 Agent 提示词](https://x.com/Khazix0918/status/2122268349707219333)中的短引文，第 2 至 10 条是对应主题的整理版。第 11 条整理自[100 倍优化思路](https://x.com/Khazix0918/status/2130126462825243134)。每条都保留了原帖链接，可在详情页点「复制出处」。引文归原作者所有。PromptKit 由社区独立开发。

## 个人模板

在右上角 **··· → 填空模板** 里直接试用「代码评审」「定位故障」「工作交接」。这三套模板由 PromptKit 提供，和上面的精选分开。点「存入我的库」可以编辑后保存原模板。本次填入的值只用于预览和复制。

如果经常只改一个模块名，可以在自己的提示词里加入填空字段。

> 请检查 {{模块名}} 的这次改动，重点关注 {{风险点}}。按严重程度列出问题，并给出验证 {{模块名}} 的测试步骤。

同名字段只填一次。**填空**只替换本次复制的内容，**复制正文**会原样保留 `{{模块名}}` 等标记。选中正文中的文字再点「插入填空」，即可把它变成字段。

![同名字段只填一次。Fill each field once and preview the result in English or Chinese.](assets/views.png)

## 常用操作

| 操作 | 用法 |
| --- | --- |
| 搜索 | 在列表里按 `/`，用空格分隔关键词，匹配标题、正文和标签 |
| 紧凑视图 | 点搜索框右侧的列表按钮，隐藏摘要。命中正文时仍会显示匹配片段 |
| 回车取用 | 在主搜索框用 ↑ ↓ 选择，Enter 复制普通提示词或打开模板填空。原来的 Shift+Enter 仍可打开模板 |
| 复制原文 | 点行末的复制图标，保留模板里的 `{{字段}}` |
| 连续搜索 | 在主搜索按 Enter 复制成功后，原搜索词会被选中。直接输入下一条，或按方向键继续选 |
| 清除筛选 | 在列表按 Esc 先清搜索词，再按一次退出标签筛选。弹窗打开时优先关闭弹窗 |
| 查看全文 | 点标题或正文摘要，Esc 返回 |
| 整理 | 用逗号分隔标签。点图钉置顶，点铅笔编辑或删除，删除后可立即撤销 |
| 保存 | Ctrl+Enter 或 ⌘+Enter。在填空页用相同快捷键复制结果 |
| 备份 | 右上角 ··· → 导出全库 JSON 备份。文件包含筛选后未显示的提示词，请妥善保管 |

复制不会打乱当前列表。下次搜索或重新加载时，置顶项保持自定顺序，普通项按最近复制排序。刷新后，如果选中的提示词被改动或移出视野，请用方向键重新选择，再按 Enter。若系统拒绝复制，面板会选中正文，此时按 Ctrl+C 或 ⌘+C。

## 本地数据

- 沙箱面板只使用自己的 JSON 存储，不访问项目、终端或聊天记录，不主动联网或读取剪贴板，也不会自动粘贴、发送或执行提示词。备份和提示词为明文，请勿存放密钥。
- 选择 **··· → 意见反馈** 时，Orca 会尝试用浏览器打开 [GitHub 反馈表单](https://github.com/fawaikuangtuzhangfei/orca-workbench-prompts/issues/new)。链接不附带提示词、日志或工作区信息。提交后内容公开，请先隐去私人信息。
- 在「导入提示词」中选择 UTF-8 JSON 文件或粘贴内容，检查新增数量后确认。首次恢复保留顺序和置顶。合并时标题与正文都相同的条目会跳过，同名但不同内容的条目会保留。
- JSON 备份保留正文、标签和置顶状态。标签排序、置顶排序、紧凑视图和快捷编号是本机偏好，换设备后需要重新设置。
- 当前库容量为 1 MiB，按紧凑 JSON 的 UTF-8 字节数计算。换设备或卸载前请先备份。导出时请等保存和刷新完成。导出的内容和数量以导出前最后一次核验的快照为准。
- 升级后请重新打开所有旧版面板。新版使用 Web Locks 让同一台设备上共享此库的面板依次写入。如果其他窗口已修改同一条，先复制保留草稿，再返回列表查看最新内容。若宿主不支持安全写入，插件会保留草稿并提示，无法保存时请检查 Orca 的插件隔离设置。
- 不同窗口可分别调整不同的快捷编号和排序位置。若两次修改冲突，请核对最新顺序或编号后重试。撤销删除时若遇到其他窗口正在保存，请等它完成后再点撤销。
- 如果保存被中断，下次写入时会自动清理新版遗留的临时分块。若保存失败后出现「清理旧版临时数据」，请先关闭其他 PromptKit 面板，再确认清理并重试保存。遇到读取异常时，请保留草稿再重试。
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

In Orca Desktop 1.4.291 or later, go to **Settings → Plugins** and install [PromptKit by fawaikuangtuzhangfei](https://orca.dev/plugins/fawaikuangtuzhangfei/orca-workbench-prompts). Open the book icon in the right sidebar. The panel follows Orca's language when it loads. Chinese locales use Simplified Chinese and other locales use English. Your saved text stays as written.

**Try a template.** Choose **··· → Starter templates** to review code, debug a failure or hand off a task. Fill in the fields and check the preview. Use Ctrl+Enter or ⌘+Enter to copy the result. Choose **Save to library** to edit and save the reusable template without the values you entered.

**Set a shortcut.** Click the bolt or press Alt+Q (⌥Q on Mac) in the library. Search across all tags, then press Enter to copy a prompt or fill in a template. Click the keyboard icon beside a result, or press Tab and Enter, to assign one of nine positions. Press Alt+1 through Alt+9 (⌥1 through ⌥9 on Mac) while the list or Quick access has focus. Changing pins and removing shortcuts leaves other numbers in place.

Your assigned numbers also appear in the main list. For a template launched from Quick access or a numbered shortcut, **Copy & return** restores the original list and filters after a successful copy. For repeated edits, open the template from the main list. The fields stay open after copying.

**Build a collection.** Browse the 11 featured prompts adapted from [@Khazix0918](https://x.com/Khazix0918)'s two posts linked above. Choose **Import all** to add the current language's set. Title and body matches keep your existing tags and gain the source tag. Open a personal prompt and choose **··· → Save a copy** to make an independent version.

**Search and copy.** Press `/` in the list and type words from a title, body or tag. Title matches rank first. In the search box, Enter copies plain text or opens a template. Shift+Enter still opens a template. To keep the original `{{fields}}`, click the copy icon on the row. Repeated fields only need one value.

**Continue searching.** After a successful Enter copy in the main search box, type over the selected query or use the arrow keys to choose another result. Esc clears the query first, then the tag filter. Clear the search to drag pins. Unpinned prompts are ordered by recent copies. Use Ctrl+Enter or ⌘+Enter to save edits.

**Using multiple windows.** Reopen all older panels after updating. Web Locks serialize library writes across panels that share the same plugin storage on this device. If another window edited the same prompt, copy your draft before going back to the list. If safe writes are unavailable, the editor keeps your draft. Check Orca's plugin isolation settings.

You can reorder separate groups or assign different shortcuts in two windows. If the changes conflict, check the latest order or shortcut before retrying. If a selected prompt changes or scrolls out of view after a refresh, use the arrow keys to select it again before pressing Enter.

**Recover a save.** The next write clears unused chunks from interrupted saves made with this version. If you see a prompt to clear older temporary data, close other PromptKit panels before confirming. Then retry your save. If Undo fails while another window is saving, wait for it to finish, then retry Undo.

**Back up your library.** Once saves and refreshes finish, choose **··· → Export full JSON backup** before switching devices or uninstalling. The file contains every prompt in the last snapshot verified before export, even those hidden by filters. The 1 MiB library and backups are plain text. Custom orders, shortcuts and compact view stay on this device.

**Privacy and feedback.** The sandboxed panel requests only `storage:own`. It never sends prompts, reads your clipboard in the background or accesses your projects or terminals. **··· → Give feedback** opens a [public GitHub issue form](https://github.com/fawaikuangtuzhangfei/orca-workbench-prompts/issues/new) in your browser without attaching any data. Remove private details before posting.

## Development

The panel runs as native ES modules. There is no build step or runtime dependency. `panel/model.js` handles data and template operations. `storage.js` validates and persists snapshots. `views.js` builds DOM nodes with text content. `app.js` handles navigation, editing and host events. The curated collection lives in `examples.js`.

### Library writes

Route every library change, including copy recency, through `store.update(library => next, onStale)`. The transform receives the latest validated snapshot under the plugin's exclusive Web Lock. A separate read followed by a write can lose a concurrent edit even if both writers check the revision. A waiting request can time out after ten seconds. An active writer keeps the lock through publication and cleanup.

The UI may learn about an external edit before the host delivers its change event. Use `onStale` to suspend use of the displayed snapshot immediately, even while a new version is still loading. Check the displayed item before copying and keep unsaved input on conflicts. Verify the revision with `store.isCurrent()` before opening the save dialog. Use a single snapshot for both the backup and its reported count.

Deleting the last prompt still publishes a head. Never treat a missing known head as an empty library. First publication requires a readable key listing containing a staged key and no head. Under the library lock, reclaim only unreferenced generations marked as written by cooperating writers. Keep all possibly live chunks when publication is uncertain. Preferences use separate locks and recheck the latest values before applying changes.

### Checks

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
python tests/i18n.py
python tests/quick_access.py
python tests/continuity.py
python tests/concurrent_windows.py
python tests/recovery.py
python tests/preference_windows.py
python tests/undo_focus.py
python tests/freshness.py
python tests/list_controls.py
python tests/batches.py
python tests/library_tools.py
python tests/macos_smoke.py
```

[MIT](LICENSE)
