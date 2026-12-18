import type { MarkdownBlock, MarkdownInline } from '@skating/core';
import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

import { MailLinked } from './MailLinked';
import { PROSE, TEXT_LINK } from './PublicFrame';

/**
 * A legal document as core reads it (`parseMarkdown`), drawn with our own elements: no HTML from
 * the file reaches the page. The first heading is the page's title; the rest are its sections, each
 * with the anchor GitHub gives it, so the document's own `(#…)` links land. A link off the site
 * opens in a new tab, and the support address is a link to write to it.
 */
export function MarkdownDocument({ blocks }: { blocks: readonly MarkdownBlock[] }) {
  return (
    <article data-slot="markdown-document" className="flex flex-col gap-(--space-4)">
      {blocks.map((block, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a block is its place in the document, which never reorders
        <Block key={i} block={block} first={i === 0} />
      ))}
    </article>
  );
}

function Block({ block, first }: { block: MarkdownBlock; first: boolean }) {
  switch (block.kind) {
    case 'heading': {
      const children = <Inline parts={block.inline} />;
      if (block.level === 1) {
        return (
          <h1
            id={block.id}
            className="m-0 scroll-mt-(--space-6) font-semibold text-disp text-fg uppercase leading-[1.1] tracking-disp"
          >
            {children}
          </h1>
        );
      }
      const Tag = block.level === 2 ? 'h2' : block.level === 3 ? 'h3' : 'h4';
      return (
        <Tag
          id={block.id}
          className={cn(
            'm-0 scroll-mt-(--space-6) font-semibold text-fg leading-[1.3]',
            block.level === 2 ? 'text-[1.1875rem]' : 'text-body',
            !first && 'mt-(--space-5)',
          )}
        >
          {children}
        </Tag>
      );
    }
    case 'paragraph':
      return (
        <p className={PROSE}>
          <Inline parts={block.inline} />
        </p>
      );
    case 'list':
      return (
        <ul
          className={cn(
            PROSE,
            'flex list-disc flex-col gap-(--space-2) pl-(--space-5) marker:text-fg3',
          )}
        >
          {block.items.map((item, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: an item is its place in the list
            <li key={i}>
              <Inline parts={item} />
            </li>
          ))}
        </ul>
      );
    default: {
      const unhandled: never = block;
      throw new Error(`unhandled block: ${String(unhandled)}`);
    }
  }
}

function Inline({ parts }: { parts: readonly MarkdownInline[] }): ReactNode {
  return parts.map((part, i) => {
    switch (part.kind) {
      case 'text':
        // biome-ignore lint/suspicious/noArrayIndexKey: a span is its place in the sentence
        return <MailLinked key={i} text={part.text} />;
      case 'strong':
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: a span is its place in the sentence
          <strong key={i} className="font-semibold text-fg">
            <Inline parts={part.children} />
          </strong>
        );
      case 'em':
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: a span is its place in the sentence
          <em key={i}>
            <Inline parts={part.children} />
          </em>
        );
      case 'code':
        return (
          <code
            // biome-ignore lint/suspicious/noArrayIndexKey: a span is its place in the sentence
            key={i}
            className="font-(family-name:--family-mono) text-[0.875em] text-fg"
          >
            {part.text}
          </code>
        );
      case 'link': {
        // Off the site: a new tab. An anchor, a path or a `mailto` stays in this one.
        const external = part.href.startsWith('https:');
        return (
          <a
            // biome-ignore lint/suspicious/noArrayIndexKey: a span is its place in the sentence
            key={i}
            href={part.href}
            className={TEXT_LINK}
            {...(external ? { target: '_blank', rel: 'noreferrer' } : {})}
          >
            <Inline parts={part.children} />
            {external && <span className="sr-only"> (opens in a new tab)</span>}
          </a>
        );
      }
      default: {
        const unhandled: never = part;
        throw new Error(`unhandled inline: ${String(unhandled)}`);
      }
    }
  });
}
