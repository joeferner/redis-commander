import type { Connection } from '../api/api.gen';

/** Where the connection goes: host and port, socket path, sentinel group or cluster, and the database */
export function connectionAddress(connection: Connection): string {
  const hostPort = `${connection.host ?? ''}:${connection.port ?? ''}`;
  switch (connection.type) {
    case 'socket':
      return `${connection.path ?? ''} db ${connection.db}`;
    case 'sentinel':
      return `${connection.sentinelName ?? 'sentinel'} via ${hostPort} db ${connection.db}`;
    case 'cluster':
      return `cluster ${hostPort}`;
    default:
      return `${hostPort} db ${connection.db}`;
  }
}

/** The name of the connection for the user: its label, else its address */
export function connectionName(connection: Connection): string {
  return connection.label || connectionAddress(connection);
}
