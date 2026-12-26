import {db} from '../db/connection.js';
import {mergeFinancialReports,localFinancialReports,platformAnalytics,platformPeriod} from './financialTelemetry.js';
export class AnalyticsService {
  static getPlatformAnalytics(days=30) {
    const {start,end,days:count}=platformPeriod(days);
    const metrics=db.prepare('SELECT * FROM club_metrics WHERE record_date BETWEEN ? AND ?').all(start,end);
    return platformAnalytics(db.prepare('SELECT * FROM clubs').all(),mergeFinancialReports(metrics,localFinancialReports(db,start,end)),count);
  }
}
