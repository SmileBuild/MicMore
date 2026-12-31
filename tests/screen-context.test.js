'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { recognizeImage, cleanOcrText } = require('../llm/deepseek-ocr');
const {
  MAX_OCR_EDGE,
  physicalSize,
  isBlankImage,
  captureWindow,
  captureDisplay,
  scaleRectToImage,
  windowRectInImage,
  toOcrPng,
  toJpegDataUrl,
} = require('../core/screen-capture');
const { RegionSession } = require('../core/region-session');

const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, text: () => body });

// nativeImage 形状的假图像：只记录尺寸与是否全黑。
function image(width, height, { black = false } = {}) {
  return {
    width, height, black,
    isEmpty: () => width === 0 || height === 0,
    getSize: () => ({ width, height }),
    resize: ({ width: w, height: h }) => image(w, h || Math.round((height * w) / width), { black }),
    toBitmap: () => Buffer.alloc(width * height * 4, black ? 0 : 200),
    crop: (rect) => image(rect.width, rect.height, { black }),
    toPNG: () => Buffer.from(`png:${width}x${height}`),
    toJPEG: (quality) => Buffer.from(`jpeg:${width}x${height}@${quality}`),
  };
}

test('OCR 请求只带 purpose 与 file 两个字段，解析前导换行并清理定位标记', async () => {
  let call;
  const result = await recognizeImage({
    image: Buffer.from('PNGDATA'), apiKey: 'sk-test',
    request: async (url, options) => {
      call = { url, options };
      return reply(200, '\n\n\n' + JSON.stringify({
        page_count: 1,
        pages: [{ index: 0, finish_reason: 'stop', text: '<｜ref｜>错误<｜/ref｜><｜box｜>[[52, 40, 948, 96]]<｜/box｜>\nTypeError: x is undefined   \n\n\n\n第 3 行' }],
      }));
    },
  });
  assert.equal(call.url, 'https://api.deepseek.com/v1/tools/ocr');
  assert.equal(call.options.headers.Authorization, 'Bearer sk-test');
  const body = call.options.body.toString('latin1');
  assert.equal((body.match(/Content-Disposition: form-data/g) || []).length, 2);
  assert.match(body, /name="purpose"\r\n\r\ntext_recognition/);
  assert.match(body, /name="file"; filename="screen\.png"\r\nContent-Type: image\/png/);
  assert.deepEqual(result, { text: '错误\nTypeError: x is undefined\n\n第 3 行', truncated: false });
});

test('OCR：200 里的 error 对象、HTTP 错误与截断页都被正确处理，不回显服务端正文', async () => {
  const run = (response) => recognizeImage({ image: Buffer.from('x'), apiKey: 'k', request: async () => response });
  await assert.rejects(run(reply(200, '{"error":{"message":"OCR did not finish in time"}}')), /识别超时/);
  await assert.rejects(run(reply(200, '{"error":{"message":"Internal Server Error secret"}}')), (error) => /识别失败/.test(error.message) && !/secret/.test(error.message));
  await assert.rejects(run(reply(400, '{"error":{"message":"Failed to recognize the file: the image could not be decoded"}}')), /无法被识别服务解析/);
  await assert.rejects(run(reply(401, 'secret')), (error) => /Key 无效/.test(error.message) && !/secret/.test(error.message));
  await assert.rejects(run(reply(429, '')), /并发请求过多/);
  await assert.rejects(run(reply(200, 'not json')), /不是合法 JSON/);
  await assert.rejects(recognizeImage({ image: Buffer.alloc(0), apiKey: 'k' }), /没有可识别的截图/);
  await assert.rejects(recognizeImage({ image: Buffer.from('x'), apiKey: '' }), /DeepSeek API Key/);
  const truncated = await run(reply(200, JSON.stringify({ pages: [{ text: 'a', finish_reason: 'length' }, { text: 'b', finish_reason: 'stop' }] })));
  assert.deepEqual(truncated, { text: 'a\n\nb', truncated: true });
  assert.equal(cleanOcrText('<|ref|>标题<|/ref|><|box|>[[1,2,3,4]]<|/box|>正文'), '标题正文');
});

test('窗口截图按句柄匹配源；找不到或全黑时返回 null 以便回退', async () => {
  const sources = [
    { id: 'window:100:0', thumbnail: image(800, 600) },
    { id: 'window:1001:0', thumbnail: image(640, 480) },
    { id: 'window:200:0', thumbnail: image(800, 600, { black: true }) },
  ];
  let request;
  const capturer = { getSources: async (options) => { request = options; return sources; } };
  const size = { width: 2560, height: 1440 };
  assert.equal((await captureWindow({ capturer, hwnd: '100', size })).width, 800);
  assert.deepEqual(request, { types: ['window'], thumbnailSize: size, fetchWindowIcons: false });
  assert.equal(await captureWindow({ capturer, hwnd: '10', size }), null);
  assert.equal(await captureWindow({ capturer, hwnd: '200', size }), null);
  assert.equal(await captureWindow({ capturer, hwnd: '', size }), null);
});

test('整屏截图按显示器 ID 选源并请求物理分辨率', async () => {
  const display = { id: 7, scaleFactor: 1.5, size: { width: 1280, height: 720 } };
  assert.deepEqual(physicalSize(display), { width: 1920, height: 1080 });
  let request;
  const capturer = {
    getSources: async (options) => {
      request = options;
      return [{ display_id: '3', thumbnail: image(100, 100) }, { display_id: '7', thumbnail: image(1920, 1080) }];
    },
  };
  assert.equal((await captureDisplay({ capturer, display })).width, 1920);
  assert.deepEqual(request, { types: ['screen'], thumbnailSize: { width: 1920, height: 1080 } });
  // Linux 等平台可能不提供 display_id：退回第一个源。
  const single = { getSources: async () => [{ display_id: '', thumbnail: image(1280, 720) }] };
  assert.equal((await captureDisplay({ capturer: single, display })).width, 1280);
  const blank = { getSources: async () => [{ display_id: '7', thumbnail: image(1920, 1080, { black: true }) }] };
  assert.equal(await captureDisplay({ capturer: blank, display }), null);
  assert.equal(isBlankImage(image(0, 0)), true);
});

test('选框从 CSS 像素换算到截图像素，并裁剪到图像范围内', () => {
  const imageSize = { width: 2880, height: 1800 };
  assert.deepEqual(scaleRectToImage({ x: 100, y: 50, width: 400, height: 300 }, { width: 1440, height: 900 }, imageSize), { x: 200, y: 100, width: 800, height: 600 });
  assert.deepEqual(scaleRectToImage({ x: 1400, y: 880, width: 400, height: 300 }, { width: 1440, height: 900 }, imageSize), { x: 2800, y: 1760, width: 80, height: 40 });
  assert.equal(scaleRectToImage({ x: 10, y: 10, width: 4, height: 4 }, { width: 1440, height: 900 }, imageSize), null);
  assert.equal(scaleRectToImage({ x: 0, y: 0, width: 10, height: 10 }, { width: 0, height: 0 }, imageSize), null);
});

test('窗口矩形只保留落在该显示器内的部分；完全在别的屏幕上时返回 null', () => {
  const display = { x: 1920, y: 0, width: 2560, height: 1440 };
  const imageSize = { width: 2560, height: 1440 };
  assert.deepEqual(windowRectInImage({ x: 2000, y: 100, width: 800, height: 600 }, display, imageSize), { x: 80, y: 100, width: 800, height: 600 });
  assert.deepEqual(windowRectInImage({ x: 1800, y: -50, width: 400, height: 300 }, display, imageSize), { x: 0, y: 0, width: 280, height: 250 });
  assert.equal(windowRectInImage({ x: 0, y: 0, width: 800, height: 600 }, display, imageSize), null);
});

test('上传前把超大截图缩到上限；缩略图只在超过宽度时缩小', () => {
  assert.equal(toOcrPng(image(1920, 1080)).toString(), 'png:1920x1080');
  assert.equal(toOcrPng(image(MAX_OCR_EDGE * 2, 1000)).toString(), `png:${MAX_OCR_EDGE}x500`);
  assert.equal(toJpegDataUrl(image(1920, 1080), { maxWidth: 360, quality: 72 }), `data:image/jpeg;base64,${Buffer.from('jpeg:360x203@72').toString('base64')}`);
  assert.equal(toJpegDataUrl(image(200, 100)), `data:image/jpeg;base64,${Buffer.from('jpeg:200x100@80').toString('base64')}`);
});

test('框选会话：确认、取消、超时与过小区域', async () => {
  const timers = [];
  const events = [];
  const session = new RegionSession({
    idFactory: () => `r${events.length}`,
    setTimer: (callback) => { timers.push(callback); return timers.length; },
    clearTimer: () => {},
    onShow: (payload) => events.push(['show', payload.regionId, payload.image]),
    onClose: (result) => events.push(['close', result.action, result.reason || '']),
  });
  const first = session.request({ image: 'data:a' });
  assert.equal(session.active, true);
  assert.equal(session.confirm('wrong', { x: 0, y: 0, width: 100, height: 100 }), false);
  assert.equal(session.confirm('r0', { x: 0, y: 0, width: 4, height: 100 }), false);
  assert.equal(session.confirm('r0', { x: -1, y: 0, width: 100, height: 100 }), false);
  assert.equal(session.confirm('r0', { x: 10.4, y: 20.6, width: 100, height: 80 }), true);
  assert.deepEqual(await first, { action: 'confirm', rect: { x: 10, y: 21, width: 100, height: 80 }, regionId: 'r0' });
  assert.equal(session.active, false);
  assert.equal(session.cancel('user'), false);

  const second = session.request({ image: 'data:b' });
  timers.at(-1)();
  assert.deepEqual(await second, { action: 'cancel', reason: 'timeout', regionId: 'r2' });

  const third = session.request({});
  const fourth = session.request({});
  assert.equal((await third).reason, 'replaced');
  assert.equal(session.cancel('user', 'not-current'), false);
  assert.equal(session.cancel('user'), true);
  assert.equal((await fourth).reason, 'user');

  const broken = new RegionSession({ onShow() { throw new Error('no window'); } });
  assert.deepEqual((await broken.request({})).reason, 'display-error');
});
