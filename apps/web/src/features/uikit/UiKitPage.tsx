import { useState } from 'react';
import { Combobox } from '../../components/Combobox';
import { CountrySelect } from '../../components/CountrySelect';
import { DateRangePicker } from '../../components/DateRangePicker';
import { Checkbox, CodeTabs, CopyField, Segmented, Tabs, Toggle } from '../../components/controls';
import { Button, Field, Input, PageHeader } from '../../components/ui';
import type { RangeState } from '../../lib/dates';
import { toast } from '../../lib/toast';

/** Design-system demo (roadmap 2.1): every shared control in one place. */
export function UiKitPage() {
  const [tab, setTab] = useState<'a' | 'b' | 'c'>('a');
  const [type, setType] = useState<'local' | 'redirect' | 'preload' | 'action'>('redirect');
  const [on, setOn] = useState(true);
  const [check, setCheck] = useState(false);
  const [opts, setOpts] = useState([
    { id: '1', name: 'Nutra' },
    { id: '2', name: 'Dating' },
    { id: '3', name: 'Sweepstakes' },
  ]);
  const [combo, setCombo] = useState<string | null>('1');
  const [range, setRange] = useState<RangeState>({ preset: 'last_7' });
  const [countries, setCountries] = useState<string[]>(['IN', 'US']);

  return (
    <>
      <PageHeader title="UI kit" />
      <div className="cards">
        <section className="card">
          <h2>Buttons</h2>
          <div className="toolbar">
            <Button variant="primary">Create</Button>
            <Button>Default</Button>
            <Button variant="danger">Delete</Button>
            <Button variant="ghost">Ghost</Button>
          </div>
          <div className="toolbar">
            <Button onClick={() => toast.success('Saved')}>Success toast</Button>
            <Button onClick={() => toast.error('The feature is not available')}>Error toast</Button>
          </div>
        </section>
        <section className="card">
          <h2>Tabs, radio, toggle</h2>
          <Tabs
            value={tab}
            onChange={setTab}
            tabs={[
              { key: 'a', label: 'Main' },
              { key: 'b', label: 'Settings' },
              { key: 'c', label: 'Notes' },
            ]}
          />
          <div style={{ height: 12 }} />
          <Segmented
            name="Demo type"
            value={type}
            onChange={setType}
            options={[
              { value: 'local', label: 'Local' },
              { value: 'redirect', label: 'Redirect' },
              { value: 'preload', label: 'Preload' },
              { value: 'action', label: 'Action' },
            ]}
          />
          <div className="toolbar" style={{ marginTop: 12 }}>
            <Toggle checked={on} onChange={setOn} label={on ? 'On' : 'Off'} />
            <Checkbox checked={check} onChange={setCheck}>
              Add more
            </Checkbox>
          </div>
        </section>
        <section className="card">
          <h2>Pickers</h2>
          <Field label="Group (type to search or create)">
            <Combobox
              value={combo}
              options={opts}
              onChange={setCombo}
              onCreate={async (name) => {
                const o = { id: String(opts.length + 1), name };
                setOpts([...opts, o]);
                return o;
              }}
            />
          </Field>
          <Field label="Countries">
            <CountrySelect value={countries} onChange={setCountries} />
          </Field>
          <Field label="Date range">
            <DateRangePicker value={range} onChange={setRange} tz="UTC" />
          </Field>
          <Field label="Input">
            <Input placeholder="Placeholder" />
          </Field>
        </section>
        <section className="card">
          <h2>Copy and code</h2>
          <CopyField value="https://tracker.example/abc123/postback?subid={subid}&status={status}" />
          <div style={{ height: 12 }} />
          <CodeTabs
            snippets={[
              { key: 'html', label: 'HTML', code: '<a href="{offer}">Go to offer</a>' },
              { key: 'js', label: 'JS', code: 'document.write(\'<a href="...">Go</a>\');' },
            ]}
          />
        </section>
      </div>
    </>
  );
}
