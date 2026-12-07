import {
  Accordion,
  Alert,
  Badge,
  Button,
  Group,
  Paper,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useState } from 'react';
import type { ClusterNode, Connection } from '../api/api.gen';
import { useServerGetServerInfo, useServerListClusterNodes } from '../api/api.hooks.gen';
import { errorMessage } from '../api/errors';
import { connectionName } from '../connections/connectionName';
import { filterSections, summary, type InfoSection } from './serverInfo';
import classes from './ServerInfoView.module.css';

/** Seconds between reloads while "Auto refresh" is on */
const AUTO_REFRESH_MS = 5000;

/**
 * The server of a connection ("info"): its main figures, all sections of "info" (filtered by a text), and for a
 * cluster "cluster info" and its nodes. Shown while no key is selected.
 */
export function ServerInfoView({ connection }: { connection: Connection }) {
  const [auto, setAuto] = useState(false);
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState<string[]>(['Server']);
  const info = useServerGetServerInfo(
    { params: { connectionId: connection.id } },
    { refetchInterval: auto ? AUTO_REFRESH_MS : false },
  );
  const isCluster = info.data?.cluster !== undefined;
  const nodes = useServerListClusterNodes(
    { params: { connectionId: connection.id } },
    { enabled: isCluster, refetchInterval: auto ? AUTO_REFRESH_MS : false },
  );

  const refresh = () => {
    void info.refetch();
    if (isCluster) void nodes.refetch();
  };
  const sections = info.data ? filterSections(info.data.sections, filter) : [];
  const cluster = info.data?.cluster
    ? filterSections([{ name: 'Cluster info', fields: info.data.cluster }], filter)
    : [];

  return (
    <Stack gap="md">
      <Group justify="space-between" wrap="nowrap">
        <Title order={2} size="h4">
          Server · {connectionName(connection)}
        </Title>
        <Group gap="xs" wrap="nowrap">
          <Switch
            size="xs"
            label="Auto refresh"
            checked={auto}
            onChange={(event) => setAuto(event.currentTarget.checked)}
          />
          <Button variant="subtle" size="compact-sm" color="gray" loading={info.isFetching && !auto} onClick={refresh}>
            Refresh
          </Button>
        </Group>
      </Group>
      <Text size="sm" c="dimmed">
        Select a key in the tree to see its value.
      </Text>

      {info.isPending && <Text c="dimmed">Loading the server info…</Text>}
      {info.isError && (
        <Alert color="red" title="The server info could not be loaded">
          {errorMessage(info.error)}
        </Alert>
      )}
      {info.data && !info.data.available && (
        <Alert color="red" title="The server cannot be queried">
          {info.data.error ?? 'Unknown error'}
        </Alert>
      )}
      {info.data?.available && (
        <>
          <SimpleGrid component="section" aria-label="Summary" cols={{ base: 2, sm: 3, lg: 5 }} spacing="xs">
            {summary(info.data).map((tile) => (
              <Paper key={tile.label} withBorder p="xs">
                <Text size="xs" c="dimmed">
                  {tile.label}
                </Text>
                <Text fw={600} className={classes.value}>
                  {tile.value}
                </Text>
              </Paper>
            ))}
          </SimpleGrid>

          {isCluster && (
            <Text size="xs" c="dimmed">
              In a cluster, "info" and these figures are of one node: the keys and the load are spread over the nodes
              below.
            </Text>
          )}
          {isCluster && <ClusterNodes nodes={nodes.data} error={nodes.error} pending={nodes.isPending} />}

          <TextInput
            aria-label="Filter the fields"
            placeholder="Filter the fields, e.g. memory"
            w={320}
            value={filter}
            onChange={(event) => setFilter(event.currentTarget.value)}
          />
          {sections.length + cluster.length === 0 ? (
            <Text c="dimmed" size="sm">
              No field matches.
            </Text>
          ) : (
            <Accordion
              multiple
              // a filter opens all sections that match
              value={filter.trim() === '' ? open : [...cluster, ...sections].map((section) => section.name)}
              onChange={setOpen}
              variant="separated"
            >
              {[...cluster, ...sections].map((section) => (
                <SectionPanel key={section.name} section={section} />
              ))}
            </Accordion>
          )}
        </>
      )}
    </Stack>
  );
}

function SectionPanel({ section }: { section: InfoSection }) {
  return (
    <Accordion.Item value={section.name}>
      <Accordion.Control>
        {section.name}{' '}
        <Text span c="dimmed" size="sm">
          ({section.fields.length})
        </Text>
      </Accordion.Control>
      <Accordion.Panel>
        <Table aria-label={section.name} verticalSpacing={2} className={classes.fields}>
          <Table.Tbody>
            {section.fields.map((field) => (
              <Table.Tr key={field.key}>
                <Table.Td className={classes.key}>{field.key}</Table.Td>
                <Table.Td>{field.value}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Accordion.Panel>
    </Accordion.Item>
  );
}

function ClusterNodes(props: { nodes: ClusterNode[] | undefined; error: unknown; pending: boolean }) {
  if (props.error) {
    return (
      <Alert color="red" title="The cluster nodes could not be loaded">
        {errorMessage(props.error)}
      </Alert>
    );
  }
  if (props.pending || !props.nodes) return <Text c="dimmed">Loading the cluster nodes…</Text>;
  return (
    <Paper withBorder>
      <Table.ScrollContainer minWidth={600}>
        <Table aria-label="Cluster nodes" verticalSpacing={4} className={classes.fields}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Address</Table.Th>
              <Table.Th>Role</Table.Th>
              <Table.Th>Slots</Table.Th>
              <Table.Th>Link</Table.Th>
              <Table.Th>Id</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {props.nodes.map((node) => (
              <Table.Tr key={node.id}>
                <Table.Td>{node.address.split('@')[0]}</Table.Td>
                <Table.Td>
                  <Group gap={4}>
                    {node.flags.map((flag) => (
                      <Badge key={flag} size="xs" variant="light" color={flag.startsWith('fail') ? 'red' : 'gray'}>
                        {flag}
                      </Badge>
                    ))}
                  </Group>
                </Table.Td>
                <Table.Td>{node.slots.join(', ') || '–'}</Table.Td>
                <Table.Td {...(node.linkState !== 'connected' && { c: 'red' })}>{node.linkState}</Table.Td>
                <Table.Td title={node.master ? `replica of ${node.master}` : undefined}>{node.id.slice(0, 8)}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
    </Paper>
  );
}
