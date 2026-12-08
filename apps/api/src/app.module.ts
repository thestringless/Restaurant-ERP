import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { SafeHttpExceptionFilter } from './common/filters/http-exception.filter';
import { JwtAuthGuard, PermissionsGuard } from './common/guards/auth.guards';
import { FetchMetadataMiddleware } from './common/middleware/fetch-metadata.middleware';
import { AggregatorsModule } from './modules/aggregators/aggregators.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { BillingModule } from './modules/billing/billing.module';
import { BranchesModule } from './modules/branches/branches.module';
import { ClosingsModule } from './modules/closings/closings.module';
import { ExpensesModule } from './modules/expenses/expenses.module';
import { HealthModule } from './modules/health/health.module';
import { InventoryModule } from './modules/inventory/inventory.module';
import { KotModule } from './modules/kot/kot.module';
import { MaintenanceModule } from './modules/maintenance/maintenance.module';
import { MenuModule } from './modules/menu/menu.module';
import { OfflineSyncModule } from './modules/offline-sync/offline-sync.module';
import { OrdersModule } from './modules/orders/orders.module';
import { PayrollModule } from './modules/payroll/payroll.module';
import { PrintersModule } from './modules/printers/printers.module';
import { ProcurementModule } from './modules/procurement/procurement.module';
import { RealtimeModule } from './modules/realtime/realtime.module';
import { ReportsModule } from './modules/reports/reports.module';
import { StaffModule } from './modules/staff/staff.module';
import { TablesModule } from './modules/tables/tables.module';
import { PrismaModule } from './prisma/prisma.module';
import { RedisModule } from './redis/redis.module';

@Module({
  imports: [
    PrismaModule,
    RedisModule,
    AuditModule,
    RealtimeModule,
    PrintersModule,
    AuthModule,
    BranchesModule,
    StaffModule,
    MenuModule,
    AggregatorsModule,
    TablesModule,
    OrdersModule,
    KotModule,
    BillingModule,
    ClosingsModule,
    OfflineSyncModule,
    InventoryModule,
    ProcurementModule,
    ExpensesModule,
    PayrollModule,
    MaintenanceModule,
    ReportsModule,
    HealthModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: PermissionsGuard,
    },
    {
      provide: APP_FILTER,
      useClass: SafeHttpExceptionFilter,
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(FetchMetadataMiddleware).forRoutes('*');
  }
}
