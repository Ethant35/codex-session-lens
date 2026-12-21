// Author: Ethan
import React, { useState } from 'react';
import { rollupForModel, type ModelUsage, type Rollup, type UsageValue } from '../rollup';
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
const modelLabel = (model: string | null) => model ?? 'Unknown model';
function tokenText({ status, observed }: UsageValue) {
  if (!observed) return 'Unknown';
  return `${status === 'lower_bound' ? 'At least ' : ''}${number.format(observed.input + observed.output)} tokens`;
}
const Split = ({ usage }: { usage: UsageValue }) => usage.observed && <small>Input {number.format(usage.observed.input)} · output {number.format(usage.observed.output)} · cached input {number.format(usage.observed.cached)}</small>;
const Row = ({ item }: { item: ModelUsage }) => <li data-status={item.usage.status}><span>{modelLabel(item.model)}</span><strong>{tokenText(item.usage)}</strong><Split usage={item.usage} /></li>;

export function RollupView({ rollup }: { rollup: Rollup }) {
  const [choice, setChoice] = useState('');
  // Prefixes keep a model literally named "unknown" separate from an unidentified one.
  const picked = rollup.models.find(item => (item.model === null ? 'unknown:' : `model:${item.model}`) === choice);
  const shown = picked ? rollupForModel(rollup, picked.model) : rollup;
  return <section className="rollup" aria-label="Usage by model and day">
    {rollup.models.length > 0 && <label className="field">Model in this report<select aria-label="Report model" value={picked ? choice : ''} onChange={event => setChoice(event.target.value)}>
      <option value="">All models</option>
      {rollup.models.map(item => <option key={item.model ?? ''} value={item.model === null ? 'unknown:' : `model:${item.model}`}>{modelLabel(item.model)}</option>)}
    </select></label>}
    <details open><summary>By model</summary>
      {shown.models.length ? <ul className="rollup-list" data-testid="rollup-models">{shown.models.map(item => <Row key={item.model ?? ''} item={item} />)}</ul> : <p className="field-hint">No usage records in this date range.</p>}
    </details>
    <details><summary>By day</summary>
      <ul className="rollup-list" data-testid="rollup-days">{shown.days.map(day => <li key={day.date ?? ''} data-date={day.date ?? 'unknown'} data-status={day.usage.status}>
        <span>{day.date ?? 'Day unknown'}</span><strong>{tokenText(day.usage)}</strong><Split usage={day.usage} />
        {!picked && day.models.length > 1 && <details><summary>Models on {day.date ?? 'unknown day'}</summary><ul className="rollup-list">{day.models.map(item => <Row key={item.model ?? ''} item={item} />)}</ul></details>}
      </li>)}</ul>
      {shown.idleDaysOmitted && <p className="field-hint">Long range: days without records are not listed.</p>}
    </details>
    <p className="field-hint">“At least” means some usage may be missing. “Unknown” means no usage could be confirmed. It is not zero.</p>
  </section>;
}
