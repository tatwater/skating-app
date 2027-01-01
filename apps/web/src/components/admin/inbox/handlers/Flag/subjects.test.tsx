import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { POST_ITEM, ROB_REPORT } from './flagFixtures';
import type { PostSubjectData } from './flagTypes';
import { PostSubject, ReportCore } from './subjects';

afterEach(cleanup);

const NONE = 'No notes on this report';
const bare = { ...ROB_REPORT, notes: null };
const ofPost = (words: { title: string | null; body: string | null }): PostSubjectData => ({
  ...(POST_ITEM.target as unknown as { post: PostSubjectData }).post,
  ...words,
});

describe('“No notes on this report”', () => {
  it('is said only when neither the report nor its post holds a word', () => {
    const { rerender } = render(<ReportCore report={bare} safety={false} />);
    expect(screen.getByText(NONE)).toBeInTheDocument();
    rerender(
      <ReportCore
        report={bare}
        safety={false}
        postWords={{ title: null, body: 'Gray ice', several: false }}
      />,
    );
    expect(screen.queryByText(NONE)).toBeNull();
    expect(screen.getByText('Gray ice')).toBeInTheDocument();
  });

  it('isn’t said of a Post’s report with the Post’s words right above it', () => {
    const { rerender } = render(
      <PostSubject post={ofPost({ title: null, body: 'Two lakes' })} safety={false} />,
    );
    expect(screen.queryByText(NONE)).toBeNull();
    rerender(<PostSubject post={ofPost({ title: null, body: ' ' })} safety={false} />);
    expect(screen.getByText(NONE)).toBeInTheDocument();
  });

  it('says the words are kept back where the server kept them', () => {
    render(<ReportCore report={{ ...bare, wordsHeld: true }} safety={false} wordsAbove />);
    expect(screen.queryByText(NONE)).toBeNull();
    expect(screen.getByText(/shown only to staff who can read hidden content/)).toBeInTheDocument();
  });
});
