import {
  ActionIcon,
  AppShell,
  Badge,
  Box,
  Button,
  Center,
  Group,
  Loader,
  Stack,
  Text,
  Title,
  Tooltip,
  UnstyledButton,
  useComputedColorScheme,
  useMantineColorScheme,
} from '@mantine/core';
import { useState } from 'react';
import type { Connection, KeyName, UiConfig } from '../api/api.gen';
import { useConfigGetUiConfig, useConnectionsListConnections } from '../api/api.hooks.gen';
import { useAuth } from '../auth/AuthContext';
import { ApiErrorAlert } from '../components/ApiErrorAlert';
import { CliConsole } from '../cli/CliConsole';
import { AddConnectionDialog } from '../connections/AddConnectionDialog';
import { connectionName } from '../connections/connectionName';
import { RemoveConnectionDialog } from '../connections/RemoveConnectionDialog';
import { KeyActionDialog, type KeyAction, type KeyActionResult } from '../keys/actions/KeyActionDialog';
import { nameId, startsWith } from '../keys/keyNames';
import { ServerInfoView } from '../server/ServerInfoView';
import { KeyDetails } from '../values/KeyDetails';
import { KeyTree, type SelectedKey } from '../keys/KeyTree';
import { ConnectionSelect } from './ConnectionSelect';
import classes from './Shell.module.css';
import { UiConfigContext } from './UiConfigContext';
import { useResize } from './useResize';

const HEADER_HEIGHT = 52;
/** Height of the bar of the CLI when it is closed */
const CLI_BAR_HEIGHT = 36;
/** The command line (36) and the syntax below it (20) of the collapsed CLI */
const CLI_LINE_HEIGHT = 56;

/**
 * The layout of the app: the connections in the header, the key tree on the left, the details of the selected key in
 * the middle and the CLI at the bottom. The tree and the CLI can be resized; their sizes at the start and whether the
 * CLI is open come from the settings of the server (ui.sidebarWidth, ui.cliHeight, ui.cliOpen).
 */
export function Shell() {
  // the settings do not change while the server runs
  const config = useConfigGetUiConfig(undefined, { staleTime: Infinity });

  if (config.isPending) {
    return (
      <Center mih="100vh">
        <Loader aria-label="Loading" />
      </Center>
    );
  }
  if (config.isError) {
    return (
      <Center mih="100vh" p="md">
        <ApiErrorAlert
          title="The settings could not be loaded"
          error={config.error}
          onRetry={() => void config.refetch()}
        />
      </Center>
    );
  }
  return (
    <UiConfigContext value={config.data}>
      <Layout config={config.data} />
    </UiConfigContext>
  );
}

function Layout({ config }: { config: UiConfig }) {
  const connections = useConnectionsListConnections();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // the first connection until the user picks one, and again if the picked one is removed
  const connection = connections.data?.find((item) => item.id === selectedId) ?? connections.data?.[0];
  const [selectedKey, setSelectedKey] = useState<SelectedKey | null>(null);
  // the selected key of another connection is not shown
  const selectedName = selectedKey && selectedKey.connectionId === connection?.id ? selectedKey.name : null;
  const [keyAction, setKeyAction] = useState<KeyAction | null>(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Connection | null>(null);
  const [cliOpen, setCliOpen] = useState(config.cliOpen);
  const [sidebarWidth, sidebarHandle] = useResize({
    initial: config.sidebarWidth,
    min: 160,
    max: () => window.innerWidth - 240,
    axis: 'x',
    direction: 1,
    label: 'Width of the key tree',
  });
  const [cliHeight, cliHandle] = useResize({
    initial: config.cliHeight,
    min: 80,
    max: () => window.innerHeight - HEADER_HEIGHT - 120,
    axis: 'y',
    direction: -1,
    label: 'Height of the CLI',
  });

  return (
    <AppShell
      header={{ height: HEADER_HEIGHT }}
      navbar={{ width: sidebarWidth, breakpoint: 0 }}
      footer={{ height: cliOpen ? cliHeight : CLI_BAR_HEIGHT + (connection ? CLI_LINE_HEIGHT : 0) }}
      padding="md"
      // no animation of the sizes: the panels follow the resize handles at once
      transitionDuration={0}
    >
      <AppShell.Header>
        <Group h="100%" px="md" gap="md" wrap="nowrap">
          <Title order={1} size="h4" style={{ whiteSpace: 'nowrap' }}>
            Redis Commander
          </Title>
          {connections.isSuccess && (
            <ConnectionSelect
              connections={connections.data}
              value={connection}
              onChange={(picked) => setSelectedId(picked.id)}
            />
          )}
          {connections.isPending && <Loader size="sm" aria-label="Loading the connections" />}
          {/* adding and removing connections changes no data in Redis: allowed in read-only mode too */}
          <Group gap={4} wrap="nowrap">
            <Button variant="subtle" size="compact-sm" onClick={() => setAdding(true)}>
              Add
            </Button>
            {connection && (
              <Button variant="subtle" color="gray" size="compact-sm" onClick={() => setRemoving(connection)}>
                Remove
              </Button>
            )}
          </Group>
          <Box flex={1} />
          {config.readOnly && (
            <Tooltip label="Data cannot be changed (redis.readOnly)">
              <Badge color="gray" variant="outline">
                Read-only
              </Badge>
            </Tooltip>
          )}
          <ColorSchemeToggle />
          <SignOutButton />
        </Group>
      </AppShell.Header>

      <AppShell.Navbar aria-label="Keys">
        {connection ? (
          // a new tree per connection: nothing expanded or selected of the previous one
          <KeyTree
            key={connection.id}
            connection={connection}
            selected={selectedName}
            onSelect={setSelectedKey}
            onAction={setKeyAction}
            onShowServer={() => setSelectedKey(null)}
          />
        ) : (
          <Text c="dimmed" size="sm" p="md">
            No connection selected.
          </Text>
        )}
        <Box className={classes.handleX} {...sidebarHandle} />
      </AppShell.Navbar>

      <AppShell.Main>
        {connections.isError && (
          <ApiErrorAlert
            title="The connections could not be loaded"
            error={connections.error}
            onRetry={() => void connections.refetch()}
          />
        )}
        {connections.isSuccess && connections.data.length === 0 && (
          <Stack align="flex-start">
            <Text c="dimmed">No Redis server is configured.</Text>
            <Button onClick={() => setAdding(true)}>Add a connection</Button>
          </Stack>
        )}
        {connection && !selectedName && <ServerInfoView key={connection.id} connection={connection} />}
        {selectedKey && selectedName && (
          // a new view per key: nothing edited of the previous one
          <KeyDetails
            key={nameId(selectedName)}
            connectionId={selectedKey.connectionId}
            name={selectedName}
            onAction={setKeyAction}
          />
        )}
      </AppShell.Main>

      <AppShell.Footer component="section" aria-label="CLI">
        {cliOpen && <Box className={classes.handleY} {...cliHandle} />}
        <UnstyledButton
          className={classes.cliBar}
          h={CLI_BAR_HEIGHT}
          px="md"
          aria-expanded={cliOpen}
          onClick={() => setCliOpen(!cliOpen)}
        >
          <Text fw={600} size="sm">
            CLI {connection ? `· ${connectionName(connection)}` : ''}
          </Text>
          <Text c="dimmed" size="sm" ml="auto">
            {cliOpen ? 'Close' : 'Open'}
          </Text>
        </UnstyledButton>
        {/* collapsed: the command line only, like the old UI; the output stays */}
        {connection && (
          <Box h={cliOpen ? cliHeight - CLI_BAR_HEIGHT : CLI_LINE_HEIGHT}>
            <CliConsole
              connection={connection}
              expanded={cliOpen}
              // the reply shows: the CLI opens, unless ui.locked keeps its height
              onRun={() => !config.locked && setCliOpen(true)}
            />
          </Box>
        )}
      </AppShell.Footer>

      <AddConnectionDialog
        opened={adding}
        onClose={() => setAdding(false)}
        onAdded={(added) => setSelectedId(added.id)}
      />
      <RemoveConnectionDialog connection={removing} onClose={() => setRemoving(null)} />
      {connection && keyAction && (
        <KeyActionDialog
          key={connection.id}
          connectionId={connection.id}
          action={keyAction}
          onClose={() => setKeyAction(null)}
          onDone={(result) => {
            setKeyAction(null);
            const next = selectionAfter(result, selectedName);
            if (next !== undefined) setSelectedKey(next && { connectionId: connection.id, name: next });
          }}
        />
      )}
    </AppShell>
  );
}

/** The key to select after a key action: undefined keeps the selection, null clears it */
function selectionAfter(result: KeyActionResult, selected: KeyName | null): KeyName | null | undefined {
  const isSelected = (name: KeyName) =>
    selected !== null && name.key === selected.key && name.keyEncoding === selected.keyEncoding;
  switch (result.kind) {
    case 'created':
      return result.name;
    case 'renamed':
      return isSelected(result.from) ? result.to : undefined;
    case 'deleted':
      return isSelected(result.name) ? null : undefined;
    case 'deletedPrefix':
      return selected && startsWith(selected, result.prefix) ? null : undefined;
    case 'changed':
      return undefined;
  }
}

function ColorSchemeToggle() {
  const { setColorScheme } = useMantineColorScheme();
  const dark = useComputedColorScheme('light') === 'dark';
  const label = dark ? 'Light colors' : 'Dark colors';

  return (
    <Tooltip label={label}>
      <ActionIcon
        variant="subtle"
        color="gray"
        aria-label={label}
        onClick={() => setColorScheme(dark ? 'light' : 'dark')}
      >
        {dark ? '☀' : '☾'}
      </ActionIcon>
    </Tooltip>
  );
}

function SignOutButton() {
  const auth = useAuth();
  if (!auth.signInRequired) return null;
  return (
    <Button variant="subtle" color="gray" size="compact-sm" onClick={auth.signOut}>
      Sign out
    </Button>
  );
}
