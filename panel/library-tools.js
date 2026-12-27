import { t } from './i18n.js'
import { icon } from './icons.js'
import { byId as $, button, node } from './views.js'

const feedbackURL = 'https://github.com/fawaikuangtuzhangfei/orca-workbench-prompts/issues/new'

// Original fill-in templates. Only the separate featured collection has a source tag.
function starters() {
  return [
    {
      title: t('代码评审', 'Review a change'),
      detail: t('检查回归风险和漏掉的测试', 'Find regressions and missing tests'),
      tags: [t('评审', 'Review')],
      body: t(
        '请评审 {{改动范围}}。从调用方追到最终结果，比较修改前后的行为。按影响列出有证据的问题，写清触发条件、代码位置和最小复现步骤。最后给出最值得补的一条回归测试。如果没有发现问题，请说明还没验证的场景。',
        'Review {{change}}. Trace the caller to the final result and compare behavior before and after the change. Rank confirmed issues by impact. For each, give the trigger, code location and shortest reproduction. Suggest one regression test. If you find no issues, describe what remains unverified.'
      )
    },
    {
      title: t('定位故障', 'Debug a failure'),
      detail: t('用一次小实验区分可能的原因', 'Test competing explanations'),
      tags: [t('排查', 'Debugging')],
      body: t(
        '我观察到 {{异常现象}}，预期是 {{预期结果}}。列出目前能确认的事实，再给出最可能的两个解释。设计一个只改变一个条件的最小实验，说明两种假设分别会产生什么结果，以及如何恢复现场。先给排查步骤，等我确认后再修改。',
        'I observed {{symptom}} and expected {{expected result}}. Separate confirmed facts from the two most likely explanations. Design a minimal test that varies one condition, predict the outcome for each explanation and explain how to restore the initial state. Share the diagnostic steps and wait for approval before making changes.'
      )
    },
    {
      title: t('工作交接', 'Hand off a task'),
      detail: t('留下验证结果和可执行的下一步', 'Summarize checks and the next step'),
      tags: [t('交接', 'Handoff')],
      body: t(
        '给接手 {{任务}} 的同事写一份简短交接。说明目标、已完成的改动和关键决定，附上可以复查的文件位置或命令。分开列出已通过、未验证和被阻塞的事项。最后给出接手人可以直接执行的第一步和成功标准。省略密钥和私人信息。',
        'Write a short handoff for the person taking over {{task}}. State the goal, completed changes and key decisions. Include relevant files or commands someone can use to check the work. Separate passed checks, unverified items and blockers. End with one actionable next step and a success criterion. Omit secrets and personal information.'
      )
    }
  ]
}

function dialog(id, title) {
  const box = document.createElement('dialog')
  box.id = id
  box.setAttribute('aria-labelledby', id + '-title')
  const heading = node('h2', '', title)
  heading.id = id + '-title'
  const close = button(t('关闭', 'Close'), 'close', null)
  close.onclick = () => box.close()
  const header = node('div', 'tool-heading')
  header.append(heading, close)
  box.append(header)
  box.addEventListener('close', () => box.remove(), { once: true })
  document.body.append(box)
  return box
}

export function showStarters(onFill) {
  const box = dialog('starter-dialog', t('填空模板', 'Starter templates'))
  box.append(node('p', '', t('选一套直接填空，也可以把模板存入个人库。', 'Fill one in now or save the template to your library.')))
  for (const [index, { detail, ...template }] of starters().entries()) {
    const choice = button(template.title, null, null)
    choice.className = 'starter'
    choice.autofocus = index === 0
    const label = node('span')
    label.append(node('strong', '', template.title), node('small', '', detail))
    choice.append(label, icon('arrow'))
    choice.onclick = () => {
      box.close()
      onFill(template)
    }
    box.append(choice)
  }
  box.showModal()
}

// Orca needs the actual button press. Never build this URL from panel data.
async function openFeedback() {
  try {
    const result = await window.orca.shell?.openExternal(feedbackURL)
    if (result?.opened || result?.reason === 'cancelled') return
  } catch {
    // Some hosts cannot open an external browser. Leave the clipboard untouched.
  }
  const box = dialog('feedback-dialog', t('意见反馈', 'Feedback'))
  const address = document.createElement('textarea')
  address.readOnly = true
  address.rows = 3
  address.value = feedbackURL
  address.setAttribute('aria-label', t('反馈地址', 'Feedback URL'))
  box.append(node('p', '', t(
    '未能打开浏览器。请复制这个地址，在 GitHub 提交反馈。内容公开，请勿附上私人信息。',
    'Copy this link to open the issue form in a browser. GitHub issues are public. Leave out private information.'
  )), address)
  box.showModal()
  address.focus()
  address.select()
}

export function setupLibraryTools({ closeMenu, onFill }) {
  const alt = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌥' : 'Alt+'
  const quick = t('快速调用', 'Quick access')
  $('quick').title = quick + ' (' + alt + 'Q)'
  $('quick').setAttribute('aria-label', quick)
  $('guide').prepend(node('h2', '', quick), node('p', '', t(
    `在列表中点闪电或按 ${alt}Q，搜索整个提示词库。点右侧键盘图标分配固定编号，之后按 ${alt}1 到 ${alt}9 即可调用。通过快速调用或编号打开模板后，点「复制并返回」会回到原列表。快捷键仅在面板内生效。`,
    `Click the bolt or press ${alt}Q in the list to search your whole library. Use the keyboard icon to assign a number, then press ${alt}1 through ${alt}9 in the list. Templates opened this way offer Copy & return to take you back to the list. Shortcuts work only in the panel.`
  )))
  const start = t('填空模板', 'Starter templates')
  const templates = button(start, 'brace', null, start)
  templates.id = 'starters'
  templates.onclick = () => {
    closeMenu()
    showStarters(onFill)
  }
  $('browse').after(templates)

  const feedback = button(t('前往 GitHub 提交公开反馈', 'Open the public feedback form on GitHub'),
    'external', null, t('意见反馈', 'Give feedback'))
  feedback.id = 'feedback'
  feedback.onclick = async () => {
    closeMenu()
    feedback.disabled = true
    try { await openFeedback() } finally { feedback.disabled = false }
  }
  $('help').after(feedback)
}
