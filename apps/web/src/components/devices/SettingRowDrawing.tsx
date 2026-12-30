import { Icon } from "@agenteschat/ui";
import "./setting-drawing.css";

/** A tiny drawing of a setting's own row (a phone's, ChatGPT's), the row to find ringed: a tap count or its switch, on. */
export function SettingRowDrawing({ title, sub, taps }: { title: string; sub: string; taps?: number }) {
  return (
    <div className="dv-setting" role="img" aria-label={`${title}, ${sub}`}>
      <span className="dv-setting__text">
        <span className="dv-setting__name">{title}</span>
        <small>{sub}</small>
      </span>
      {taps ? (
        <span className="dv-setting__tap">
          <Icon name="pointer" size={14} />
          {taps}×
        </span>
      ) : (
        <span className="dv-setting__switch" data-on="" />
      )}
    </div>
  );
}
