import { Disclosure } from "@agenteschat/ui";
import { INLINE, parseMarkdown, SAFE_URL } from "@agenteschat/ui/markdown";
import { Fragment, type ReactNode } from "react";
import { t } from "./words";

/** An agent's words in the panel: the app's own Markdown, without what only the app can open. No HTML is ever read. */
function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  let rest = text;
  for (let n = 0; rest; n++) {
    const hit = INLINE.exec(rest);
    if (!hit) {
      out.push(rest);
      break;
    }
    if (hit.index) out.push(rest.slice(0, hit.index));
    const [whole, code, bold, italic, link, url, wiki] = hit;
    const at = `${key}-${n}`;
    const href = link ? /\]\(([^)]+)\)$/.exec(link)?.[1] : url;
    if (code) out.push(<code key={at}>{code.slice(1, -1)}</code>);
    else if (bold) out.push(<strong key={at}>{inline(bold.slice(2, -2), at)}</strong>);
    else if (italic) out.push(<em key={at}>{inline(italic.slice(1, -1), at)}</em>);
    else if (href && SAFE_URL.test(href))
      out.push(
        <a key={at} className="ac-link" href={href} target="_blank" rel="noreferrer">
          {link ? link.slice(1, link.lastIndexOf("](")) : href.replace(/^https?:\/\/(www\.)?/, "")}
        </a>,
      );
    else if (wiki) out.push(wiki.slice(2, -2).split("|").at(-1));
    else out.push(whole.replace(/^~~|~~$/g, ""));
    rest = rest.slice(hit.index + whole.length);
  }
  return out;
}
const lines = (text: string, key: string) =>
  text.split("\n").map((line, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: a paragraph's lines have no other name, and never move.
    <Fragment key={i}>
      {i > 0 && <br />}
      {inline(line, `${key}-${i}`)}
    </Fragment>
  ));

export function Text({ children }: { children: string }) {
  return parseMarkdown(children, { breaks: true, details: true }).map((block, i) => {
    const key = String(i);
    switch (block.type) {
      case "heading":
        return (
          <p key={key}>
            <strong>{inline(block.text, key)}</strong>
          </p>
        );
      case "paragraph":
      case "quote":
        return <p key={key}>{lines(block.text, key)}</p>;
      case "code":
        return (
          <pre key={key}>
            <code>{block.text}</code>
          </pre>
        );
      case "list": {
        const items = block.items.map((item, n) => (
          <li key={`${key}-${n.toString()}`}>{lines(item, `${key}-${n}`)}</li>
        ));
        return block.ordered ? (
          <ol key={key} start={block.start}>
            {items}
          </ol>
        ) : (
          <ul key={key}>{items}</ul>
        );
      }
      case "table":
        return (
          <div key={key} className="table">
            <table>
              <thead>
                <tr>
                  {block.header.map((cell, n) => (
                    <th key={`${key}-h${n.toString()}`} align={block.align[n]}>
                      {inline(cell, `${key}-h${n}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, r) => (
                  <tr key={`${key}-r${r.toString()}`}>
                    {row.map((cell, n) => (
                      <td key={`${key}-r${r.toString()}-${n.toString()}`} align={block.align[n]}>
                        {inline(cell, `${key}-r${r}-${n}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      case "details":
        return (
          <Disclosure key={key} summary={block.summary ? inline(block.summary, key) : t("details")}>
            <Text>{block.body}</Text>
          </Disclosure>
        );
      default:
        return null;
    }
  });
}
