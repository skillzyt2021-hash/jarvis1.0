import { useState } from "react";
import { Check, Copy } from "lucide-react";

interface MessageContentProps {
  text: string;
}

function CodeBlock({ code, lang }: { code: string; lang: string }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = () => {
    void navigator.clipboard?.writeText(code).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="my-2 rounded-xl overflow-hidden border border-[var(--border)] bg-black/55">
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-white/10 text-[10px] font-mono-num text-[var(--text-tertiary)]">
        <span>{lang || "code"}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 hover:text-white transition cursor-pointer"
          aria-label="Copy code"
        >
          {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>
      <pre className="p-3 text-[11px] leading-relaxed font-mono-num text-slate-100 overflow-x-auto apple-scroll">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function renderInline(line: string, keyPrefix: string) {
  const parts: Array<string | React.ReactNode> = [];
  const tokenRe = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g;
  let lastIdx = 0;
  let m: RegExpExecArray | null;
  let idx = 0;

  while ((m = tokenRe.exec(line)) !== null) {
    if (m.index > lastIdx) parts.push(line.slice(lastIdx, m.index));
    const tok = m[0];
    if (tok.startsWith("`")) {
      parts.push(
        <code
          key={`${keyPrefix}-c-${idx++}`}
          className="px-1.5 py-0.5 rounded bg-black/30 font-mono-num text-[11px] text-[var(--text-primary)]"
        >
          {tok.slice(1, -1)}
        </code>
      );
    } else if (tok.startsWith("**")) {
      parts.push(
        <strong key={`${keyPrefix}-b-${idx++}`} className="font-semibold text-[var(--text-primary)]">
          {tok.slice(2, -2)}
        </strong>
      );
    } else if (tok.startsWith("[")) {
      const linkMatch = tok.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
      if (linkMatch) {
        parts.push(
          <a
            key={`${keyPrefix}-a-${idx++}`}
            href={linkMatch[2]}
            target="_blank"
            rel="noreferrer"
            className="text-[var(--accent)] hover:underline"
          >
            {linkMatch[1]}
          </a>
        );
      } else {
        parts.push(tok);
      }
    }
    lastIdx = m.index + tok.length;
  }
  if (lastIdx < line.length) parts.push(line.slice(lastIdx));
  return parts;
}

export function MessageContent({ text }: MessageContentProps) {
  const blocks: Array<{ kind: "code"; lang: string; content: string } | { kind: "text"; content: string }> = [];
  const fenceRe = /```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g;
  let last = 0;
  let m: RegExpExecArray | null;

  while ((m = fenceRe.exec(text)) !== null) {
    if (m.index > last) blocks.push({ kind: "text", content: text.slice(last, m.index) });
    blocks.push({ kind: "code", lang: m[1] || "", content: m[2].replace(/\n$/, "") });
    last = m.index + m[0].length;
  }
  if (last < text.length) blocks.push({ kind: "text", content: text.slice(last) });

  return (
    <div className="space-y-1.5 break-words">
      {blocks.map((block, bIdx) => {
        if (block.kind === "code") {
          return <CodeBlock key={`cb-${bIdx}`} code={block.content} lang={block.lang} />;
        }
        const lines = block.content.split("\n");
        const nodes: React.ReactNode[] = [];
        let listItems: Array<{ ordered: boolean; text: string }> = [];

        const flushList = (keyBase: string) => {
          if (listItems.length === 0) return;
          const ordered = listItems[0].ordered;
          const Tag = ordered ? "ol" : "ul";
          nodes.push(
            <Tag
              key={keyBase}
              className={`my-1 pl-4 space-y-0.5 ${ordered ? "list-decimal" : "list-disc"}`}
            >
              {listItems.map((item, li) => (
                <li key={li}>{renderInline(item.text, `${keyBase}-${li}`)}</li>
              ))}
            </Tag>
          );
          listItems = [];
        };

        lines.forEach((rawLine, lIdx) => {
          const line = rawLine.trim();
          if (!line) {
            flushList(`l-${bIdx}-${lIdx}`);
            return;
          }
          const headingMatch = line.match(/^#{1,3}\s+(.+)$/);
          if (headingMatch) {
            flushList(`l-${bIdx}-${lIdx}`);
            nodes.push(
              <p key={`h-${bIdx}-${lIdx}`} className="font-semibold text-[var(--text-primary)] pt-1">
                {renderInline(headingMatch[1], `h-${bIdx}-${lIdx}`)}
              </p>
            );
            return;
          }
          const ulMatch = line.match(/^[-*•]\s+(.+)$/);
          if (ulMatch) {
            listItems.push({ ordered: false, text: ulMatch[1] });
            return;
          }
          const olMatch = line.match(/^\d+\.\s+(.+)$/);
          if (olMatch) {
            listItems.push({ ordered: true, text: olMatch[1] });
            return;
          }
          flushList(`l-${bIdx}-${lIdx}`);
          nodes.push(
            <p key={`p-${bIdx}-${lIdx}`} className="leading-relaxed">
              {renderInline(line, `p-${bIdx}-${lIdx}`)}
            </p>
          );
        });
        flushList(`l-${bIdx}-end`);
        return <div key={`tb-${bIdx}`} className="space-y-1">{nodes}</div>;
      })}
    </div>
  );
}
