'use strict';

/**
 * “看屏幕”的截图策略。
 *
 * 只依赖注入的 capturer（Electron desktopCapturer）与 nativeImage 形状的图像对象，
 * 便于在 Node 测试中用假对象验证。截图只在内存中流转，本模块不读写磁盘。
 */

// OCR 接口不需要超过这个边长；过大的图片只增加上传时间。
const MAX_OCR_EDGE = 3200;
const MIN_CROP_EDGE = 16;

function physicalSize(display) {
  const scale = Number(display?.scaleFactor) || 1;
  return {
    width: Math.round(display.size.width * scale),
    height: Math.round(display.size.height * scale),
  };
}

// 硬件加速或受保护的窗口可能截出全黑图像；缩到 16×16 后抽样判断。
function isBlankImage(image) {
  if (!image || image.isEmpty()) return true;
  const { width, height } = image.getSize();
  if (width < 2 || height < 2) return true;
  const sample = image.resize({ width: 16, height: 16, quality: 'good' });
  const bitmap = sample.toBitmap();
  for (let offset = 0; offset + 3 < bitmap.length; offset += 4) {
    if (bitmap[offset] > 12 || bitmap[offset + 1] > 12 || bitmap[offset + 2] > 12) {
      return false;
    }
  }
  return true;
}

async function captureWindow({ capturer, hwnd, size }) {
  if (!hwnd) return null;
  const sources = await capturer.getSources({
    types: ['window'],
    thumbnailSize: size,
    fetchWindowIcons: false,
  });
  // Windows 上源 ID 形如 window:<HWND 十进制>:0，与原生 helper 上报的句柄一致。
  const prefix = `window:${hwnd}:`;
  const source = sources.find((item) => String(item.id).startsWith(prefix));
  return source && !isBlankImage(source.thumbnail) ? source.thumbnail : null;
}

async function captureDisplay({ capturer, display }) {
  const sources = await capturer.getSources({
    types: ['screen'],
    thumbnailSize: physicalSize(display),
  });
  const source = sources.find((item) => String(item.display_id) === String(display.id))
    || sources[0];
  return source && !isBlankImage(source.thumbnail) ? source.thumbnail : null;
}

function clampRect(rect, bounds) {
  const x = Math.max(0, Math.min(bounds.width, Math.round(rect.x)));
  const y = Math.max(0, Math.min(bounds.height, Math.round(rect.y)));
  const width = Math.max(0, Math.min(bounds.width - x, Math.round(rect.width)));
  const height = Math.max(0, Math.min(bounds.height - y, Math.round(rect.height)));
  return width >= MIN_CROP_EDGE && height >= MIN_CROP_EDGE ? { x, y, width, height } : null;
}

// 把相对于“来源矩形”的选框换算为图像像素矩形。
// 框选层用 CSS 像素，截图用物理像素，两者通过各自的尺寸比例对齐。
function scaleRectToImage(rect, sourceSize, imageSize) {
  if (!sourceSize?.width || !sourceSize?.height) return null;
  const scaleX = imageSize.width / sourceSize.width;
  const scaleY = imageSize.height / sourceSize.height;
  return clampRect({
    x: rect.x * scaleX,
    y: rect.y * scaleY,
    width: rect.width * scaleX,
    height: rect.height * scaleY,
  }, imageSize);
}

// 窗口矩形与显示器矩形同为物理像素（虚拟桌面坐标）；返回窗口在该显示器截图中的位置。
function windowRectInImage(windowRect, displayRect, imageSize) {
  const left = Math.max(windowRect.x, displayRect.x);
  const top = Math.max(windowRect.y, displayRect.y);
  const right = Math.min(windowRect.x + windowRect.width, displayRect.x + displayRect.width);
  const bottom = Math.min(windowRect.y + windowRect.height, displayRect.y + displayRect.height);
  if (right <= left || bottom <= top) return null;
  return scaleRectToImage(
    { x: left - displayRect.x, y: top - displayRect.y, width: right - left, height: bottom - top },
    { width: displayRect.width, height: displayRect.height },
    imageSize,
  );
}

function toOcrPng(image) {
  const { width, height } = image.getSize();
  const edge = Math.max(width, height);
  const scaled = edge > MAX_OCR_EDGE
    ? image.resize({ width: Math.round((width * MAX_OCR_EDGE) / edge), quality: 'best' })
    : image;
  return scaled.toPNG();
}

function toJpegDataUrl(image, { maxWidth = 0, quality = 80 } = {}) {
  const { width } = image.getSize();
  const scaled = maxWidth && width > maxWidth
    ? image.resize({ width: maxWidth, quality: 'good' })
    : image;
  return `data:image/jpeg;base64,${scaled.toJPEG(quality).toString('base64')}`;
}

module.exports = {
  MAX_OCR_EDGE,
  physicalSize,
  isBlankImage,
  captureWindow,
  captureDisplay,
  scaleRectToImage,
  windowRectInImage,
  toOcrPng,
  toJpegDataUrl,
};
