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
interface Food {
  region: string;
  dishes: string[];
}
interface Reply {
  places: Place[] | null; // null when the sights lookup failed
  food: Food | null;
  located: boolean;
}
type State = { status: 'loading' } | { status: 'error'; message: string } | ({ status: 'done' } & Reply);

/** Sights and local food around a stop (Wikipedia geosearch + a curated dish table, via our API). */
export default function Nearby({ stop }: { stop: Stop }) {
  const { get } = useTripCtx();
  const [state, setState] = useState<State>({ status: 'loading' });
  // The context is rebuilt on every sync; only refetch when the stop changes.
  const getRef = useRef(get);

  useEffect(() => {
    let live = true;
    getRef.current<Reply>(`/stops/${stop.id}/nearby`).then(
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
  const { places, food } = state;
  const search = encodeURIComponent(`restaurants near ${stop.name}`);
  return (
    <div className="nearby">
      <section aria-labelledby="nb-see">
        <h3 id="nb-see" className="label">
          See
        </h3>
        {places === null ? (
          <p className="muted small">Sights are unavailable right now. Try again in a moment.</p>
        ) : places.length === 0 ? (
          <p className="muted small">Nothing notable listed within 10 km.</p>
        ) : (
          <>
            <p className="muted small">Within 10 km, from Wikipedia. Landmarks first, then nearest.</p>
            <ul className="list">
              {places.map((p) => (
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
        )}
      </section>
      <section aria-labelledby="nb-eat">
        <h3 id="nb-eat" className="label">
          Eat
        </h3>
        {food ? (
          <>
            <p className="muted small">What {food.region} is known for:</p>
            <ul className="chips">
              {food.dishes.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          </>
        ) : (
          <p className="muted small">No local dishes on file for this area yet.</p>
        )}
        <p className="small">
          <a href={`https://www.openstreetmap.org/search?query=${search}`} target="_blank" rel="noopener noreferrer">
            Find restaurants near {stop.name} on OpenStreetMap
          </a>
        </p>
      </section>
    </div>
  );
}
