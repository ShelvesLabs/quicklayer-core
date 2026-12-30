// Who was playing what, and when: the spans of an import and of the history, asked for the ones
// that cross in time.

/** The time one session or one folded day takes. */
export interface Span {
  readonly appId: number;
  readonly account?: string;
  readonly device: string;
  readonly origin?: string;
  readonly start: number;
  readonly end: number;
  readonly activeMs: number;
  readonly folded: boolean;
  /** How many sessions a folded day holds. */
  readonly sessions?: number;
}

// An account nobody told may be any of them.
const sameAccount = (a: Span, b: Span) =>
  a.account === undefined || b.account === undefined || a.account === b.account;

/** Whether two spans come from different sources. */
export const otherPlay = (a: Span, b: Span) => a.origin !== b.origin;

/** One game's spans, asked in order of start: what already ended by then is let go. */
class Timeline {
  private next = 0;
  private live: Span[] = [];
  constructor(private readonly spans: readonly Span[]) {}

  crossing(item: Span): Span[] {
    while (this.next < this.spans.length && this.spans[this.next].start < item.end)
      this.live.push(this.spans[this.next++]);
    this.live = this.live.filter((s) => s.end > item.start);
    return this.live.filter((s) => s.start < item.end && sameAccount(s, item));
  }

  add(item: Span): void {
    this.live.push(item);
  }
}

/** The spans of every game, each on its own line. */
export class Timelines {
  private readonly games = new Map<number, Timeline>();

  constructor(spans: readonly Span[]) {
    const byGame = new Map<number, Span[]>();
    for (const span of [...spans].sort((a, b) => a.start - b.start)) {
      const game = byGame.get(span.appId);
      if (game) game.push(span);
      else byGame.set(span.appId, [span]);
    }
    for (const [appId, game] of byGame) this.games.set(appId, new Timeline(game));
  }

  /** The spans of the same game and account that cross `item`. */
  crossing(item: Span): Span[] {
    return this.games.get(item.appId)?.crossing(item) ?? [];
  }

  add(item: Span): void {
    const game = this.games.get(item.appId) ?? new Timeline([]);
    game.add(item);
    this.games.set(item.appId, game);
  }
}
