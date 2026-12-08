import { Prisma, TableStatus } from '@chick-city/database';

/**
 * Transitions a dine-in FloorTable and any merged child tables to CLEANING
 * and closes its open TableOccupancySession cleanly.
 */
export async function releaseTableOnOrderClose(
  tx: Prisma.TransactionClient,
  tableId: string,
  now: Date,
): Promise<void> {
  const session = await tx.tableOccupancySession.findFirst({
    where: { tableId, vacatedAt: null },
    orderBy: { seatedAt: 'desc' },
  });

  if (session) {
    const dwellMinutes = Math.max(
      0,
      Math.round((now.getTime() - session.seatedAt.getTime()) / 60_000),
    );
    await tx.tableOccupancySession.update({
      where: { id: session.id },
      data: { vacatedAt: now, dwellMinutes },
    });
  }

  const releaseData = {
    status: TableStatus.CLEANING,
    activeOrderId: null,
    currentPax: 0,
    seatedAt: null,
    mergedIntoTableId: null,
  };

  await tx.floorTable.update({
    where: { id: tableId },
    data: releaseData,
  });

  await tx.floorTable.updateMany({
    where: { mergedIntoTableId: tableId },
    data: releaseData,
  });
}
