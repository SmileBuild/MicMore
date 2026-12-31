import appIcon from "../../assets/icon.png";

export function BrandMark() {
  return (
    <img
      className="brand-mark"
      src={appIcon}
      alt=""
      aria-hidden="true"
      draggable={false}
    />
  );
}
