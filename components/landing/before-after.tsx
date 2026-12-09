import { getBusinessSettingsServer, getPublicBeforeAfter, getPublicServiceAreas } from '@/lib/business-config-server';
import { serviceAreaText } from '@/lib/formatters';
import { BeforeAfterCarousel } from './before-after-carousel';

export async function BeforeAfter() {
  const items = await getPublicBeforeAfter();
  if (items.length === 0) return null;

  const settings = await getBusinessSettingsServer();
  const displayMode = settings.before_after_display_mode === 'hover' ? 'hover' : 'slider';
  const statCount = Number(settings.before_after_stat_count ?? 500) || 500;
  const statRegion = settings.before_after_stat_region || serviceAreaText(await getPublicServiceAreas(), false);

  return (
    <section id="before-after" className="py-16 md:py-24 bg-white overflow-hidden">
      <div className="container">
        <div className="text-center max-w-2xl mx-auto mb-12">
          <p className="text-xs uppercase tracking-[0.2em] text-muted-foreground mb-3">Our Work</p>
          <h2 className="font-heading text-4xl md:text-5xl text-foreground">This Is Clean.</h2>
        </div>
        <BeforeAfterCarousel
          items={items}
          displayMode={displayMode}
          statCount={statCount}
          statRegion={statRegion}
        />
      </div>
    </section>
  );
}
