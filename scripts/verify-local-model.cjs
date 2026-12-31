'use strict';

// Optional real-weight smoke check. Downloads are deliberately not initiated.
// node scripts/verify-local-model.cjs <model-id> <user-data-root> [test.wav]
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const [id, root, audioPath] = process.argv.slice(2);
if (!id || !root) throw new Error('用法：node scripts/verify-local-model.cjs <模型 ID> <应用数据目录> [测试 WAV]');
const electronPath = require.resolve('electron');
require.cache[electronPath] = { id: electronPath, filename: electronPath, loaded: true, exports: { app: { getPath: () => path.resolve(root) } } };

async function verify() {
  const asr = require('../asr/models');
  const llm = require('../llm/models');
  if (llm.getLlmModel(id)) {
    assert.ok(llm.isLlmModelReady(id), '请先在应用中下载此模型');
    const local = require('../llm/local');
    // Repeated loading, inference and disposal catch native lifecycle failures.
    for (let run = 1; run <= 2; run++) {
      const text = await local.postProcessLocal('今天下午三点开会请准时参加', '给下面的中文句子添加标点，不要解释，直接返回句子。', { llmLocalModelId: id });
      assert.ok(text.trim());
      assert.doesNotMatch(text, /<think>|<\|im_start\|>/);
      console.log(JSON.stringify({ id, run, text }));
      await local.resetLocalLlm();
    }
  } else {
    assert.ok(asr.getModel(id), '未知模型');
    assert.ok(asr.isModelReady(id), '请先在应用中下载此模型');
    assert.ok(audioPath, '语音模型验证需要测试 WAV 文件');
    const { transcribeWithPaths } = require('../asr/recognizer-core');
    const text = transcribeWithPaths(fs.readFileSync(audioPath), { modelId: id, paths: asr.modelPaths(id), language: 'auto' });
    assert.ok(text.trim());
    console.log(JSON.stringify({ id, text }));
  }
  console.log('模型加载、推理与释放验证通过');
}
verify().catch(error => { console.error(error); process.exitCode = 1; });
