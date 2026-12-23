import type { ReactNode } from "react";

export function PageHead({
  title,
  text,
  actions,
}: {
  title: string;
  text?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="page-head">
      <div>
        <h1 className="page-title display">
          <span key={title}>{title}</span>
        </h1>
        {text ? <p className="page-text">{text}</p> : null}
      </div>
      {actions ? <div className="page-actions">{actions}</div> : null}
    </header>
  );
}
