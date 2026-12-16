import { Construction } from 'lucide-react';
import { PageHeader } from '../../components/ui';

export function PlaceholderPage({ title, phase }: { title: string; phase?: number }) {
  return (
    <>
      <PageHeader title={title} />
      <div className="empty-state">
        <Construction size={36} strokeWidth={1.4} />
        <div>{phase ? `This page is built in Phase ${phase}.` : 'There is nothing at this address.'}</div>
      </div>
    </>
  );
}
