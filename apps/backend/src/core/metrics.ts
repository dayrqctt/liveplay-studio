export class Metrics {
  private requests = 0;
  private errors = 0;
  record(statusCode: number): void {
    this.requests += 1;
    if (statusCode >= 500) this.errors += 1;
  }
  snapshot(activeConnections: number, startedAt: number) {
    return {
      uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
      memory: process.memoryUsage(),
      activeConnections,
      requests: { total: this.requests, errors: this.errors },
    };
  }
}
