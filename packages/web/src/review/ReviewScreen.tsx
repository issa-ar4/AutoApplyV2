import { useEffect, useState } from 'react';
import { api, type ReviewCardData } from '../api.ts';
import { ErrorNote, errorText } from '../components/ui.tsx';
import { ReviewCard } from './ReviewCard.tsx';

/** One card per job, highest relevance first. */
export function ReviewScreen({ runId }: { runId?: string }) {
  const [cards, setCards] = useState<ReviewCardData[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.review(runId).then(setCards, (err: unknown) => setError(errorText(err)));
  }, [runId]);

  if (error) return <ErrorNote error={error} />;
  if (!cards) return <p role="status">Loading…</p>;
  if (cards.length === 0) {
    return (
      <p className="text-sm text-slate-600">
        Nothing to review. Run a pipeline from the home screen to fill this list.
      </p>
    );
  }
  return (
    <div className="space-y-6">
      <p className="text-sm text-slate-600">
        {cards.length} job{cards.length === 1 ? '' : 's'} to review. Nothing is sent until you press
        Apply.
      </p>
      {cards.map((card) => (
        <ReviewCard key={card.application.id} card={card} />
      ))}
    </div>
  );
}
