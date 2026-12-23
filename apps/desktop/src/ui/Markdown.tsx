import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { call } from "~/lib/backend";
import { attempt } from "~/lib/store";

/** Text written by the author of a plugin. HTML in it stays text, pictures are left out. */
export function Markdown({ text }: { text: string }) {
  return (
    <div className="markdown selectable">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        disallowedElements={["img", "input"]}
        components={{
          a: ({ href, children }) => (
            <a
              href={href}
              onClick={(event) => {
                event.preventDefault();
                if (href && /^https?:/.test(href)) void attempt(call("open_url", { url: href }));
              }}
            >
              {children}
            </a>
          ),
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
