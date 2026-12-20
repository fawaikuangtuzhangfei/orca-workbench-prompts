// A short attributed quotation and nine practical restatements of the same
// discussion, followed by a separate performance prompt. No personal data.
const agentPost = 'https://x.com/Khazix0918/status/2122268349707219333'
const speedPost = 'https://x.com/Khazix0918/status/2130126462825243134'
export const curatedTag = '卡兹克提示词'

/** @param {string} title @param {string} tag @param {string} body */
function prompt(title, tag, body, { source = agentPost, quoted = false } = {}) {
  return { title, tags: [tag], body, source, quoted }
}

export const examples = [
  prompt('第一性原理找根因', '排查',
    '从第一性原理出发，找到最本质原因，修复一下。',
    { quoted: true }),
  prompt('先问清楚，再给三版方案', '规划',
    '先问我几个会影响决策的问题，弄清楚我的偏好和取舍。等我回答后，给出三个有明显区别的方案，讲清各自适合什么情况。'),
  prompt('重新定义问题', '思考',
    '先质疑一下我的提法。我最终想要什么结果？我描述的现象背后可能有什么原因？如果我已经把某种做法当成了目标，请帮我重新表述真正值得解决的问题。'),
  prompt('推演二阶、三阶影响', '评审',
    '顺着这次改动多推演两步。用户会怎么调整行为？其他模块会受到什么牵连？再往后，哪些地方会变得更复杂、更难维护？'),
  prompt('跨领域找解法', '思考',
    '跳出当前行业，看看还有谁遇到过本质相同的难题。他们是怎么解决的？比较适用条件和代价，再选出最值得我们借鉴的做法。'),
  prompt('站在反方挑战方案', '评审',
    '假设你最看好的方案其实是错的。替反对者提出最有力的论证，找出反例和容易失效的边界。重新比较可选方案，告诉我你现在会怎么选。'),
  prompt('从 Git 历史识别包袱', '源码',
    '沿着 Git 提交、关键 PR 和架构变化，查清重要设计当初要解决什么问题。区分仍有必要的约束和已经过时的做法，列出哪些负担可以安全去掉，并给出依据。'),
  prompt('从接手者视角简化代码', '维护',
    '假如明天由一位经验丰富、初次接触项目的工程师接手，弄懂整个项目有多难？找出含混的命名、不必要的抽象、模糊的职责和隐含的背景知识，给出更容易理解的写法。'),
  prompt('排查近期 PR 引入的卡顿', '性能',
    '逐个检查近期合入的 PR，找出最可能让程序跑慢的几处改动。沿实际执行路径追踪，比较改动前后的耗时，按影响排序，说明哪里会卡、怎么优化、怎样验证。'),
  prompt('从反复返工中提炼规则', '复盘',
    '把近期的缺陷、回滚和反复修改放在一起看。哪些问题源自同一个原因？把能提前预防的部分写成项目约定、自动检查或可复用的 Skill，说明下次该在什么时候用。'),
  prompt('100 倍性能挑战', '性能',
    '资源预算不变，保留全部功能和结果的准确性，系统仍要运行稳定、易于维护。怎样把当前最关键的性能指标提升 100 倍？\n\n从第一性原理重新推导，看看哪些工作能省掉，哪些架构和技术选择值得重做。用代码和实测数据估算上限。先给出依据、预期收益和验证办法，等我确认后再动手。',
    { source: speedPost })
]
