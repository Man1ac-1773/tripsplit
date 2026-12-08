import { useEffect, useRef, useState } from 'react';
import { formatKm } from '../../../shared/geo';
import type { Stop } from '../../../shared/types';
import { Empty, ErrorNote, Spinner } from '../../components/ui';
import { ApiError } from '../../lib';
import { useTripCtx } from './context';

interface Place {
  title: string;
  description: string;
  distanceM: number;
  url: string;
}
type State = { status: 'loading' } | { status: 'error'; message: string } | { status: 'done'; places: Place[]; located: boolean };

/** Notable places around a stop (Wikipedia geosearch, fetched through our API). */
export default function Nearby({ stop }: { stop: Stop }) {
  const { get } = useTripCtx();
  const [state, setState] = useState<State>({ status: 'loading' });
  // The context is rebuilt on every sync; only refetch when the stop changes.
  const getRef = useRef(get);

  useEffect(() => {
    let live = true;
    getRef.current<{ places: Place[]; located: boolean }>(`/stops/${stop.id}/nearby`).then(
      (r) => live && setState({ status: 'done', ...r }),
      (e) => live && setState({ status: 'error', message: e instanceof ApiError ? e.message : 'Could not load suggestions' }),
    );
    return () => {
      live = false;
    };
  }, [stop.id]);

  if (state.status === 'loading') return <Spinner label={`Finding places near ${stop.name}`} />;
  if (state.status === 'error') return <ErrorNote error={state.message} />;
  if (!state.located)
    return (
      <Empty title="We couldn't find this stop on the map">
        <p>Try renaming it to a city or town, like "Jaipur".</p>
      </Empty>
    );
  if (state.places.length === 0) return <Empty title="Nothing notable listed within 10 km" />;
  return (
    <>
      <p className="muted small">Sights within 10 km, from Wikipedia. Landmarks first, then nearest.</p>
      <ul className="list nearby">
        {state.places.map((p) => (
          <li key={p.url} className="row">
            <span>
              <a href={p.url} target="_blank" rel="noopener noreferrer">
                {p.title}
              </a>
              {p.description && <span className="muted small block">{p.description}</span>}
            </span>
            <span className="mono muted">{formatKm(p.distanceM / 1000)}</span>
          </li>
        ))}
      </ul>
    </>
  );
}
