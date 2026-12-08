'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import React from 'react';
import { findNavItemBySlug } from '@chick-city/shared';
import { ErpShell } from '../../../components/ErpShell';

const MODULE_SUITES: Record<number, string> = {
  0: 'Core Security & Multi-Branch Foundation',
  1: 'POS, Floor Plan & Kitchen Operations',
  2: 'GST Invoicing, Cash Closing & Offline POS',
  3: 'Inventory, Recipe BOM & Procurement',
  4: 'Overheads, Utilities, Equipment & Repairs',
  5: 'Zomato & Swiggy Delivery Integration',
  6: 'Executive Analytics & Tax Reporting',
};

export default function ModuleRoadmapPage() {
  const params = useParams<{ slug: string }>();
  const slug = params?.slug ?? '';
  const navItem = findNavItemBySlug(slug);

  const title = navItem?.label ?? 'ERP Module Workspace';
  const description =
    navItem?.description ?? 'Explore this Chick City Restaurant OS workspace module.';
  const suiteLabel = MODULE_SUITES[navItem?.phase ?? 1] ?? 'Restaurant OS Module';

  return (
    <ErpShell breadcrumb={title}>
      <div className="heading">
        <div>
          <div className="eyebrow">CHICK CITY RESTAURANT OS</div>
          <h1>{title}</h1>
          <p>{description}</p>
        </div>
        <Link href="/" className="btn">
          ← Back to Dashboard
        </Link>
      </div>

      <section className="panel" style={{ textAlign: 'center', padding: '56px 28px' }}>
        <div className="ico" style={{ margin: '0 auto 14px', width: 46, height: 46, fontSize: 20 }}>
          {navItem?.icon ?? '⌘'}
        </div>
        <span className="status info" style={{ marginBottom: 12 }}>
          {suiteLabel}
        </span>
        <h2 style={{ fontSize: 20, marginTop: 8 }}>{title}</h2>
        <p style={{ maxWidth: 520, margin: '8px auto 22px', lineHeight: 1.65 }}>
          {description} Access is governed by your active outlet role and verified audit trail.
        </p>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
          <Link href="/" className="btn">
            Return to Executive Overview
          </Link>
          <Link href="/security" className="btn primary">
            Inspect Security Controls
          </Link>
        </div>
      </section>
    </ErpShell>
  );
}
