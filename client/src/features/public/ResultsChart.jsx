// M3 — one horizontal Recharts bar chart for one post (FR-14). Loaded lazily by ResultsPage so the
// chart library is only downloaded on the results page.
// Colour is never the only signal: winners get a star in the label and are listed in the table below.
import { Bar, BarChart, Cell, LabelList, ResponsiveContainer, XAxis, YAxis } from 'recharts';

const WINNER = '#0f5c39'; // brand-700, 8:1 on white
const TIE = '#b45309'; // amber-700, 5:1 on white
const OTHER = '#64748b'; // slate-500, 4.8:1 on white

const shorten = (text, max = 16) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export default function ResultsChart({ candidates, label }) {
  const data = candidates.map((c) => ({
    ...c,
    axisName: `${c.isWinner ? '★ ' : ''}${shorten(c.name)}`,
  }));
  return (
    <div role="img" aria-label={label} style={{ height: Math.max(110, data.length * 44 + 24) }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 36, bottom: 4, left: 4 }}>
          <XAxis type="number" hide allowDecimals={false} domain={[0, (max) => Math.max(1, max)]} />
          <YAxis
            type="category"
            dataKey="axisName"
            width={118}
            axisLine={false}
            tickLine={false}
            tick={{ fontSize: 12, fill: '#0f172a' }}
          />
          <Bar dataKey="votes" isAnimationActive={false} radius={[0, 4, 4, 0]}>
            {data.map((d) => (
              <Cell key={d.candidateId} fill={d.isWinner ? WINNER : d.tieFlag ? TIE : OTHER} />
            ))}
            <LabelList dataKey="votes" position="right" style={{ fontSize: 12, fill: '#0f172a', fontWeight: 600 }} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
