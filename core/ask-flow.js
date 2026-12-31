'use strict';

const { ProcessCancelledError } = require('./process-job');

/**
 * “问一下”的一次完整流程：生成答案 → 记录历史 → 展示答案卡片 → 返回用户的选择。
 *
 * 答案从不自动粘贴。历史在卡片出现之前写入，关闭卡片或被新的语音动作打断
 * 都不会丢失已生成的答案。真正的插入/复制由调用方（主进程）执行。
 */
async function runAskFlow({
  question,
  context = null,
  ask,
  ensureActive,
  recover,
  showCard,
  addHistory = () => {},
}) {
  let answer;
  for (;;) {
    ensureActive();
    try {
      answer = await ask({ question, context: context?.text || '' });
      ensureActive();
      if (typeof answer?.text !== 'string' || !answer.text.trim()) {
        throw new Error('AI 返回为空');
      }
      break;
    } catch (error) {
      ensureActive();
      // 与翻译/编辑一致：AI 失败时保留问题，由用户决定重试或取消。
      const result = await recover({
        text: '',
        rawText: question,
        modeName: '问一下',
        autoPaste: false,
        error: error.message || 'AI 处理未完成',
        canRetry: true,
      });
      if (result.action !== 'retry') throw new ProcessCancelledError('已取消');
    }
  }

  try {
    addHistory(answer);
  } catch {
    // 历史写入失败不影响本次回答。
  }

  const card = await showCard(answer);
  const action = ['insert', 'copy', 'copy-context'].includes(card?.action)
    ? card.action
    : 'close';
  return { answer, action };
}

module.exports = { runAskFlow };
