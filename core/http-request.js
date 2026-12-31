'use strict';

const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { URL } = require('url');
const { ProcessCancelledError } = require('./process-job');

/**
 * 基于 Node 原生 http/https 的请求工具，供需要 multipart 上传的适配器使用
 * （Electron 主进程里 fetch + FormData + Blob 存在兼容性问题）。
 */
function buildMultipart(fields, files) {
  const boundary = '----micmoreBoundary' + crypto.randomUUID().replace(/-/g, '');
  const parts = [];

  for (const [name, value] of Object.entries(fields)) {
    parts.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`
    ));
  }

  for (const [name, { data, filename, contentType }] of Object.entries(files)) {
    parts.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${name}"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`
    ));
    parts.push(Buffer.isBuffer(data) ? data : Buffer.from(data));
    parts.push(Buffer.from('\r\n'));
  }

  parts.push(Buffer.from(`--${boundary}--\r\n`));

  return {
    body: Buffer.concat(parts),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

function nodeRequest(urlStr, options = {}) {
  const { method = 'GET', headers = {}, body = null, timeoutMs = 60000, signal } = options;
  const parsed = new URL(urlStr);
  const mod = parsed.protocol === 'https:' ? https : http;

  return new Promise((resolve, reject) => {
    let settled = false;
    const reqOptions = {
      hostname: parsed.hostname,
      port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
      path: parsed.pathname + parsed.search,
      method,
      headers: { ...headers },
    };

    if (body) {
      reqOptions.headers['Content-Length'] = body.length;
    }

    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      callback(value);
    };

    const req = mod.request(reqOptions, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const resBody = Buffer.concat(chunks);
        finish(resolve, {
          ok: res.statusCode >= 200 && res.statusCode < 300,
          status: res.statusCode,
          headers: res.headers,
          text: () => resBody.toString('utf8'),
          json: () => JSON.parse(resBody.toString('utf8')),
        });
      });
      // 响应头已到、正文中途断开时不会触发 end；不处理的话调用方会永远等待。
      res.on('error', (error) => finish(reject, error));
      res.on('close', () => {
        if (!res.complete) finish(reject, new Error('服务响应中途断开'));
      });
    });

    const timer = setTimeout(() => {
      req.destroy(new Error(`请求超时 (${timeoutMs}ms)`));
    }, timeoutMs);
    const onAbort = () => req.destroy(new ProcessCancelledError());
    req.on('error', (err) => finish(reject, err));

    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }

    if (body) req.write(body);
    req.end();
  });
}

module.exports = { buildMultipart, nodeRequest };
