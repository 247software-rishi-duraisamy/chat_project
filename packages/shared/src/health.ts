export type ServiceStatus = 'up' | 'down';

export interface HealthResponse {
  status: 'ok' | 'degraded';
  uptimeSeconds: number;
  services: {
    database: ServiceStatus;
  };
}
