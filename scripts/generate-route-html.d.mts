export interface RouteMetadata {
  path: string;
  output?: string;
  title: string;
  description: string;
}

export const shareableRoutes: readonly RouteMetadata[];
export function renderRouteHtml(template: string, route: RouteMetadata): string;
