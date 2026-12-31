import { useState } from "react";
import type { MouseEvent } from "react";

interface Point {
  x: number;
  y: number;
}
interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const MIN_EDGE = 8;

function toRect(a: Point, b: Point): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}

// “看屏幕·框选区域”：在冻结的画面上拖出矩形，松开即确认。
// 窗口铺满被冻结的显示器，所以这里的 CSS 像素坐标与该显示器一一对应。
export function RegionSelect({
  image,
  onConfirm,
  onCancel,
}: {
  image: string;
  onConfirm: (rect: Rect) => void;
  onCancel: () => void;
}) {
  const [start, setStart] = useState<Point | null>(null);
  const [end, setEnd] = useState<Point | null>(null);
  const rect = start && end ? toRect(start, end) : null;

  // 框选层铺满整个窗口，鼠标不会移出，不需要指针捕获。
  function onMouseDown(event: MouseEvent<HTMLDivElement>) {
    if (event.button !== 0) {
      onCancel();
      return;
    }
    const point = { x: event.clientX, y: event.clientY };
    setStart(point);
    setEnd(point);
  }
  function onMouseMove(event: MouseEvent<HTMLDivElement>) {
    if (start) setEnd({ x: event.clientX, y: event.clientY });
  }
  function onMouseUp() {
    if (rect && rect.width >= MIN_EDGE && rect.height >= MIN_EDGE)
      onConfirm(rect);
    // 误触或区域太小：清空后可重新拖动。
    setStart(null);
    setEnd(null);
  }

  return (
    <div
      className="region-select"
      role="application"
      aria-label="框选要识别的屏幕区域"
      onMouseDown={onMouseDown}
      onMouseMove={onMouseMove}
      onMouseUp={onMouseUp}
      onContextMenu={(event) => event.preventDefault()}
    >
      <img src={image} alt="" draggable={false} />
      {rect ? (
        <div
          className="region-box"
          style={{
            left: rect.x,
            top: rect.y,
            width: rect.width,
            height: rect.height,
          }}
        />
      ) : (
        <div className="region-shade" />
      )}
      <p className="region-hint">
        看屏幕 · 框选区域 — 拖动选择要识别的范围 · Esc 或右键取消
      </p>
    </div>
  );
}
