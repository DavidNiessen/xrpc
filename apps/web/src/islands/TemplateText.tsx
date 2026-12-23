import "./template-input.css";
/** Colours a template: variables with their filters and optional parts. */
export default function TemplateText({ source }: { source: string }) {
  const pieces = source.split(/(\{(?:\\.|[^}])*\}?|\[\[|\]\])/);
  let at = 0;
  return pieces.map((piece) => {
    const key = at;
    at += piece.length;
    if (piece.startsWith("{")) {
      return (
        <span key={key} className="t-variable">
          {piece}
        </span>
      );
    }
    if (piece === "[[" || piece === "]]") {
      return (
        <span key={key} className="t-optional">
          {piece}
        </span>
      );
    }
    return piece;
  });
}
