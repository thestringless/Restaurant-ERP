import type { Permission } from './rbac.js';

export interface NavItem {
  id: string;
  label: string;
  icon: string;
  href: string;
  description: string;
  phase: 0 | 1 | 2 | 3 | 4 | 5 | 6;
  requiredPermission?: Permission;
}

export interface NavGroup {
  title: string;
  items: NavItem[];
}

export const CHICK_CITY_NAV_GROUPS: NavGroup[] = [
  {
    title: 'MAIN',
    items: [
      {
        id: 'dashboard',
        label: 'Dashboard',
        icon: '▦',
        href: '/',
        description: 'Live executive overview of Chick City branch sales, orders, targets, and operational alerts.',
        phase: 0,
      },
      {
        id: 'pos-new-order',
        label: 'POS / New Order',
        icon: '＋',
        href: '/pos',
        description: 'Start dine-in, takeaway, phone and home-delivery orders from one shared order flow.',
        phase: 1,
        requiredPermission: 'pos:order:create',
      },
      {
        id: 'table-occupancy',
        label: 'Table Management',
        icon: '◫',
        href: '/tables',
        description: 'Visual floor layout, live table occupancy, dwell timers, pax tracking, and table transfers.',
        phase: 1,
        requiredPermission: 'pos:order:create',
      },
      {
        id: 'order-management',
        label: 'Order Management',
        icon: '☷',
        href: '/orders',
        description: 'Track order status from entry through preparation, payment and dispatch.',
        phase: 1,
        requiredPermission: 'pos:order:create',
      },
      {
        id: 'menu-stations',
        label: 'Menu & Stations',
        icon: '▤',
        href: '/menu',
        description: 'Configure menu categories, item variants, modifiers, GST slabs, kitchen stations, and 86 toggles.',
        phase: 1,
        requiredPermission: 'branch:read',
      },
      {
        id: 'online-orders',
        label: 'Zomato & Swiggy',
        icon: '⚡',
        href: '/online-orders',
        description: 'Unified Zomato & Swiggy live order acceptance, SLA countdown, item 86-ing, and payout sync.',
        phase: 5,
        requiredPermission: 'aggregator:manage',
      },
      {
        id: 'kitchen-display',
        label: 'Kitchen Display',
        icon: '♨',
        href: '/kds',
        description: 'View station-wise kitchen tickets (KOT) and update preparation status in real time.',
        phase: 1,
        requiredPermission: 'kot:send',
      },
      {
        id: 'reception-monitor',
        label: 'Reception Monitor',
        icon: '◉',
        href: '/reception',
        description: 'Coordinate live orders, pickup queues, bill printing and rider handover.',
        phase: 1,
        requiredPermission: 'pos:order:create',
      },
    ],
  },
  {
    title: 'BILLING & FINANCE',
    items: [
      {
        id: 'billing-invoices',
        label: 'Billing & Invoices',
        icon: '▤',
        href: '/billing',
        description: 'Create GST invoices from confirmed orders, process split bills, and manage authorized adjustments.',
        phase: 2,
        requiredPermission: 'report:sales:read',
      },
      {
        id: 'refunds-voids',
        label: 'Refunds & Voids',
        icon: '↶',
        href: '/refunds',
        description: 'Manage immutable credit notes and Manager-approved reversals with reason codes and audit trail.',
        phase: 2,
        requiredPermission: 'report:sales:read',
      },
      {
        id: 'expenses',
        label: 'Expenses',
        icon: '◫',
        href: '/expenses',
        description: 'Record daily operational overheads, petty cash payouts, and receipt attachments.',
        phase: 4,
        requiredPermission: 'expense:create',
      },
      {
        id: 'utility-bills',
        label: 'Utility Bills',
        icon: '⚡',
        href: '/utilities',
        description: 'Track electricity, commercial LPG/PNG gas, water, internet, generator fuel, and spike alerts.',
        phase: 4,
        requiredPermission: 'utility:manage',
      },
      {
        id: 'labour-payroll',
        label: 'Labour & Payroll',
        icon: '♙',
        href: '/payroll',
        description: 'Manage shift rosters, overtime, salary advances, deductions and wage schedules.',
        phase: 4,
        requiredPermission: 'expense:approve',
      },
      {
        id: 'daily-closing',
        label: 'Daily Closing',
        icon: '◷',
        href: '/daily-closing',
        description: 'Reconcile opening float, cash sales, refunds, drawer expenses and denomination counts.',
        phase: 2,
        requiredPermission: 'report:sales:read',
      },
    ],
  },
  {
    title: 'INVENTORY & OPERATIONS',
    items: [
      {
        id: 'ingredients-stock',
        label: 'Ingredients & Stock',
        icon: '▤',
        href: '/inventory',
        description: 'Maintain ingredient units, recipe BOM deductions, par alerts, and physical stock counts.',
        phase: 3,
        requiredPermission: 'inventory:read',
      },
      {
        id: 'purchase-orders',
        label: 'Purchase Orders',
        icon: '▣',
        href: '/purchase-orders',
        description: 'Manage suppliers, PO approvals, GRN goods receipts, and 3-way invoice matching.',
        phase: 3,
        requiredPermission: 'inventory:read',
      },
      {
        id: 'wastage-management',
        label: 'Wastage Management',
        icon: '⚠',
        href: '/wastage',
        description: 'Record approved spoilage and wastage with food-cost variance tracking.',
        phase: 3,
        requiredPermission: 'inventory:read',
      },
      {
        id: 'equipment-services',
        label: 'Equipment Services',
        icon: '⚙',
        href: '/equipment',
        description: 'Track fryers, chillers, hoods, ACs, warranties, AMCs, and preventive maintenance schedules.',
        phase: 4,
        requiredPermission: 'equipment:manage',
      },
      {
        id: 'work-orders',
        label: 'Work Orders',
        icon: '⚒',
        href: '/work-orders',
        description: 'Assign technician/vendor repair tickets with SLA timers, parts cost, and photo proof.',
        phase: 4,
        requiredPermission: 'work_order:manage',
      },
    ],
  },
  {
    title: 'REPORTS & ANALYTICS',
    items: [
      {
        id: 'sales-analytics',
        label: 'Sales & Time Patterns',
        icon: '▥',
        href: '/sales-analytics',
        description: 'Top-selling menu engineering, hour-by-day revenue heatmaps, and channel mix analytics.',
        phase: 6,
        requiredPermission: 'report:sales:read',
      },
      {
        id: 'table-reports',
        label: 'Table Occupancy Reports',
        icon: '◩',
        href: '/table-reports',
        description: 'RevPASH, turnover rate, average dwell time, and section occupancy trends.',
        phase: 6,
        requiredPermission: 'report:sales:read',
      },
      {
        id: 'profit-loss',
        label: 'Profit & Loss',
        icon: '⌁',
        href: '/profit-loss',
        description: 'Net sales minus food cost, aggregator commissions, utilities, maintenance, and payroll.',
        phase: 6,
        requiredPermission: 'report:pnl:read',
      },
      {
        id: 'gst-reports',
        label: 'GST Reports',
        icon: '▧',
        href: '/gst-reports',
        description: 'GSTR-1 invoice register, HSN summary, credit notes, and Purchase ITC exports.',
        phase: 6,
        requiredPermission: 'report:pnl:read',
      },
    ],
  },
  {
    title: 'ADMINISTRATION & SECURITY',
    items: [
      {
        id: 'branches',
        label: 'Branches',
        icon: '⌂',
        href: '/branches',
        description: 'Manage Chick City outlets, GSTIN/FSSAI registration, and multi-branch isolation.',
        phase: 0,
        requiredPermission: 'branch:read',
      },
      {
        id: 'staff-roles',
        label: 'Staff & Roles',
        icon: '♙',
        href: '/staff',
        description: 'Manage RBAC roles, branch assignments, masked contact info, and terminal PIN access.',
        phase: 0,
        requiredPermission: 'staff:read',
      },
      {
        id: 'audit-logs',
        label: 'Audit Logs',
        icon: '☷',
        href: '/audit-logs',
        description: 'Tamper-evident SHA-256 hash-chained operational and security audit trail.',
        phase: 0,
        requiredPermission: 'audit:read',
      },
      {
        id: 'security-center',
        label: 'Security & MFA',
        icon: '◈',
        href: '/security',
        description: 'Configure TOTP MFA, register POS terminal devices, and test ABAC dual-control policies.',
        phase: 0,
      },
    ],
  },
];

export const ALL_NAV_ITEMS: NavItem[] = CHICK_CITY_NAV_GROUPS.flatMap((g) => g.items);

export function findNavItemBySlug(slug: string): NavItem | undefined {
  return ALL_NAV_ITEMS.find((item) => item.id === slug || item.href === `/modules/${slug}`);
}
