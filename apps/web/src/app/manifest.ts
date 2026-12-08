import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Chick City — Restaurant OS',
    short_name: 'Chick City ERP',
    description:
      'Multi-branch Restaurant ERP for POS, KOT/KDS, GST billing, inventory, facility management, and Zomato/Swiggy integration.',
    start_url: '/',
    display: 'standalone',
    background_color: '#f5f7fa',
    theme_color: '#1e6db8',
  };
}
