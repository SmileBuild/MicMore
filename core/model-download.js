'use strict';

const fs = require('node:fs');
const https = require('node:https');
const { createHash } = require('node:crypto');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');

function normalizeDownloadRegion(value = 'china') {
  if (!['china', 'global'].includes(value)) throw new Error('下载环境必须是中国国内或海外');
  return value;
}

function modelFiles(model) { return model.files || [model.file]; }

function downloadSources(model) {
  const suffix = `${model.repo}/resolve/${model.revision || 'main'}/`;
  const sources = [];
  if (model.modelscopeRepo) sources.push({
    id: 'modelscope', label: 'ModelScope 魔搭（国内）', region: 'china',
    base: `https://modelscope.cn/models/${model.modelscopeRepo}/resolve/master/`,
  });
  sources.push(
    { id: 'hf-mirror', label: 'HF-Mirror（国内镜像）', region: 'china', base: `https://hf-mirror.com/${suffix}` },
    { id: 'huggingface', label: 'Hugging Face（海外）', region: 'global', base: `https://huggingface.co/${suffix}` },
  );
  return sources.map(({ base, ...source }) => ({ ...source,
    files: modelFiles(model).map(file => ({ file, url: base + file.split('/').map(encodeURIComponent).join('/') })),
  }));
}

function modelInfo(model) {
  return {
    id: model.id, name: model.name, approxMB: model.approxMB,
    langs: model.langs, description: model.description, license: model.license,
    recommendedMemoryGB: model.recommendedMemoryGB, verifiedAt: model.verifiedAt,
    sources: downloadSources(model),
  };
}

function isFileReady(filePath, artifact) {
  try {
    const stat = fs.statSync(filePath);
    return stat.isFile() && stat.size > 0 && (!artifact?.size || stat.size === artifact.size);
  } catch { return false; }
}

function responseFor(url, redirectsLeft = 8) {
  return new Promise((resolve, reject) => {
    if (new URL(url).protocol !== 'https:') return reject(new Error('模型下载仅允许 HTTPS'));
    const request = https.get(url, { headers: { 'User-Agent': 'micmore' } }, response => {
      if ([301, 302, 303, 307, 308].includes(response.statusCode)) {
        response.resume();
        if (!response.headers.location || redirectsLeft <= 0) return reject(new Error('模型下载重定向过多'));
        try { resolve(responseFor(new URL(response.headers.location, url).href, redirectsLeft - 1)); }
        catch (error) { reject(error); }
      } else if (response.statusCode !== 200) {
        response.resume();
        reject(new Error(`HTTP ${response.statusCode}`));
      } else resolve(response);
    });
    request.on('error', reject);
    request.setTimeout(30000, () => request.destroy(new Error('下载超时（30 秒无响应）')));
  });
}

async function downloadFile(url, destination, onBytes, artifact = {}) {
  const temporary = `${destination}.tmp`;
  try {
    const response = await responseFor(url);
    const length = Number(response.headers['content-length']) || 0;
    const contentType = String(response.headers['content-type'] || '');
    if (/text\/html|application\/(?:json|x-git-lfs)/i.test(contentType)) {
      response.resume();
      throw new Error('下载源返回了网页或错误信息，请切换下载环境');
    }
    let received = 0;
    const hash = createHash('sha256');
    const meter = new Transform({ transform(chunk, _encoding, callback) {
      received += chunk.length;
      hash.update(chunk);
      onBytes?.(received, artifact.size || length);
      callback(null, chunk);
    } });
    await pipeline(response, meter, fs.createWriteStream(temporary));
    if (!received || (length && received !== length) || (artifact.size && received !== artifact.size)) {
      throw new Error('模型文件不完整，请重试');
    }
    if (artifact.sha256 && hash.digest('hex') !== artifact.sha256) throw new Error('模型文件校验失败，请重试');
    await fs.promises.rename(temporary, destination);
  } catch (error) {
    await fs.promises.rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

async function downloadModelFile(model, file, destination, onBytes, region = 'china', onSource) {
  normalizeDownloadRegion(region);
  const sources = downloadSources(model).filter(source => region === 'china' || source.region === 'global');
  const errors = [];
  for (const source of sources) {
    const url = source.files.find(item => item.file === file)?.url;
    if (!url) throw new Error('模型文件不在下载目录中');
    onSource?.(source);
    try {
      await downloadFile(url, destination, onBytes, model.artifacts?.[file]);
      return;
    } catch (error) { errors.push(`${source.label}: ${error.message}`); }
  }
  throw new Error(`下载失败 ${file}；${errors.join('；')}。可切换下载环境后重试。`);
}

module.exports = { normalizeDownloadRegion, modelFiles, downloadSources, modelInfo, isFileReady, downloadFile, downloadModelFile };
