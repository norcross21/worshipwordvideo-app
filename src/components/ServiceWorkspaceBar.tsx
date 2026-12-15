import { ArrowRight, Check, Library, Plus } from 'lucide-react';
import type { SavedService } from '../data/localServices';

interface ServiceWorkspaceBarProps {
  services: SavedService[];
  activeService: SavedService | null;
  loading?: boolean;
  saveState?: 'idle' | 'saving' | 'saved' | 'error';
  showViewPlan?: boolean;
  onViewPlan?: () => void;
  onSelectService: (service: SavedService) => Promise<void> | void;
  onCreateService: () => void;
  onManageServices: () => void;
}

export function ServiceWorkspaceBar({
  services,
  activeService,
  loading = false,
  saveState = 'idle',
  showViewPlan = false,
  onViewPlan,
  onSelectService,
  onCreateService,
  onManageServices,
}: ServiceWorkspaceBarProps) {
  const choices = activeService && !services.some((service) => service.id === activeService.id)
    ? [activeService, ...services]
    : services;

  // Keep the initial finder screen completely uncluttered until the user has a service.
  if (!activeService && choices.length === 0 && !loading) {
    return null;
  }

  const selectService = (serviceId: string) => {
    const service = choices.find((candidate) => candidate.id === serviceId);
    if (service && service.id !== activeService?.id) void onSelectService(service);
  };

  const status = saveState === 'saving'
    ? 'Saving…'
    : saveState === 'error'
      ? 'Not saved'
      : activeService
        ? `${activeService.items?.length ?? 0} video${activeService.items?.length === 1 ? '' : 's'}`
        : `${choices.length} saved service${choices.length === 1 ? '' : 's'}`;

  return (
    <section className={`service-workspace ${activeService ? 'has-service' : ''}`} aria-label="Current worship service">
      {activeService ? (
        <>
          <span className="service-workspace__active-icon" aria-hidden="true"><Check size={15} /></span>
          <label className="service-workspace__select">
            <span>Planning</span>
            <select
              aria-label="Current service"
              value={activeService.id}
              disabled={loading || saveState === 'error'}
              onChange={(event) => selectService(event.target.value)}
            >
              {choices.map((service) => (
                <option key={service.id} value={service.id}>{service.title}</option>
              ))}
            </select>
          </label>
          <span className={`service-workspace__status is-${saveState}`} role="status">{status}</span>
        </>
      ) : (
        <div className="service-workspace__empty">
          <strong>{loading ? 'Loading your services…' : 'Saved services ready'}</strong>
          <span>{loading ? 'Please wait a moment.' : 'Click + on any song to add it, or resume a previous service.'}</span>
        </div>
      )}
      <div className="service-workspace__actions">
        {activeService && showViewPlan && onViewPlan && (
          <button type="button" className="service-workspace__open" onClick={onViewPlan}>
            Open plan <ArrowRight size={14} aria-hidden="true" />
          </button>
        )}
        <button type="button" className="service-workspace__new" onClick={onCreateService}><Plus size={15} /> {activeService ? 'New' : 'New service'}</button>
        {(activeService || choices.length > 0) && <button type="button" className="service-workspace__manage" onClick={onManageServices} aria-label="Manage saved services" title="Manage saved services"><Library size={16} /><span>Manage</span></button>}
      </div>
    </section>
  );
}
