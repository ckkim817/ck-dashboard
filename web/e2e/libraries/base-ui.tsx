// Base UI under the real rules of the server. `Select` and `ScrollArea` would add a <style>, which the CSP blocks, so the provider is part of the test.
import { AlertDialog } from '@base-ui/react/alert-dialog';
import { Combobox } from '@base-ui/react/combobox';
import { CSPProvider } from '@base-ui/react/csp-provider';
import { Dialog } from '@base-ui/react/dialog';
import { Menu } from '@base-ui/react/menu';
import { Popover } from '@base-ui/react/popover';
import { ScrollArea } from '@base-ui/react/scroll-area';
import { Select } from '@base-ui/react/select';
import { Switch } from '@base-ui/react/switch';
import { Tabs } from '@base-ui/react/tabs';
import { Toast } from '@base-ui/react/toast';
import { Tooltip } from '@base-ui/react/tooltip';
import type { ReactElement } from 'react';
import { createRoot } from 'react-dom/client';

const PHASES = ['계획', '구현', '리뷰'];
const popup = 'rounded border border-line bg-card p-3 text-ink';

function Toasts(): ReactElement {
  const { toasts, add } = Toast.useToastManager();
  return (
    <>
      <button type="button" onClick={() => add({ title: '저장했습니다.' })}>
        알림
      </button>
      <Toast.Portal>
        <Toast.Viewport className="fixed right-4 bottom-4 w-60">
          {toasts.map((toast) => (
            <Toast.Root key={toast.id} toast={toast} className={popup}>
              <Toast.Title />
            </Toast.Root>
          ))}
        </Toast.Viewport>
      </Toast.Portal>
    </>
  );
}

function Page(): ReactElement {
  return (
    <main className="flex flex-wrap items-start gap-4 bg-page p-4 text-ink">
      <Dialog.Root>
        <Dialog.Trigger>창</Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 bg-black/40" />
          <Dialog.Popup className={`fixed top-20 left-20 ${popup}`}>
            <Dialog.Title>창의 제목</Dialog.Title>
            <Dialog.Close>창 닫기</Dialog.Close>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
      <AlertDialog.Root>
        <AlertDialog.Trigger>확인</AlertDialog.Trigger>
        <AlertDialog.Portal>
          <AlertDialog.Popup className={`fixed top-20 left-20 ${popup}`}>
            <AlertDialog.Title>확인의 제목</AlertDialog.Title>
            <AlertDialog.Close>확인 닫기</AlertDialog.Close>
          </AlertDialog.Popup>
        </AlertDialog.Portal>
      </AlertDialog.Root>
      <Popover.Root>
        <Popover.Trigger>설명</Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner sideOffset={8}>
            <Popover.Popup className={popup}>
              <Popover.Title>설명의 제목</Popover.Title>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
      <Menu.Root>
        <Menu.Trigger>메뉴</Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner>
            <Menu.Popup className={popup}>
              <Menu.Item>첫 항목</Menu.Item>
              <Menu.Item>둘째 항목</Menu.Item>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
      <Tooltip.Provider delay={0}>
        <Tooltip.Root>
          <Tooltip.Trigger>도움말</Tooltip.Trigger>
          <Tooltip.Portal>
            <Tooltip.Positioner>
              <Tooltip.Popup className={popup}>짧은 도움말</Tooltip.Popup>
            </Tooltip.Positioner>
          </Tooltip.Portal>
        </Tooltip.Root>
      </Tooltip.Provider>
      <Select.Root defaultValue="계획">
        <Select.Trigger aria-label="단계">
          <Select.Value />
        </Select.Trigger>
        <Select.Portal>
          <Select.Positioner>
            <Select.Popup className={popup}>
              <Select.List>
                {PHASES.map((phase) => (
                  <Select.Item key={phase} value={phase}>
                    <Select.ItemText>{phase}</Select.ItemText>
                  </Select.Item>
                ))}
              </Select.List>
            </Select.Popup>
          </Select.Positioner>
        </Select.Portal>
      </Select.Root>
      <Combobox.Root items={PHASES}>
        <Combobox.Input aria-label="찾기" className="rounded border border-line" />
        <Combobox.Portal>
          <Combobox.Positioner>
            <Combobox.Popup className={popup}>
              <Combobox.List>
                {(phase: string) => (
                  <Combobox.Item key={phase} value={phase}>
                    {phase}
                  </Combobox.Item>
                )}
              </Combobox.List>
            </Combobox.Popup>
          </Combobox.Positioner>
        </Combobox.Portal>
      </Combobox.Root>
      <Tabs.Root defaultValue="하나">
        <Tabs.List>
          <Tabs.Tab value="하나">하나</Tabs.Tab>
          <Tabs.Tab value="둘">둘</Tabs.Tab>
          <Tabs.Indicator />
        </Tabs.List>
        <Tabs.Panel value="하나">첫 화면</Tabs.Panel>
        <Tabs.Panel value="둘">둘째 화면</Tabs.Panel>
      </Tabs.Root>
      <Switch.Root aria-label="켜기" className="h-6 w-10 rounded border border-line">
        <Switch.Thumb className="block size-5 bg-accent" />
      </Switch.Root>
      <ScrollArea.Root className="h-20 w-40">
        <ScrollArea.Viewport className="h-full">
          <ScrollArea.Content>
            {PHASES.map((phase) => (
              <p key={phase} className="py-4">
                {phase}
              </p>
            ))}
          </ScrollArea.Content>
        </ScrollArea.Viewport>
        <ScrollArea.Scrollbar className="w-2 bg-line">
          <ScrollArea.Thumb className="w-2 bg-ink" />
        </ScrollArea.Scrollbar>
      </ScrollArea.Root>
      <Toast.Provider>
        <Toasts />
      </Toast.Provider>
    </main>
  );
}
const element = document.getElementById('app');
if (element !== null)
  createRoot(element).render(
    <CSPProvider disableStyleElements>
      <Page />
    </CSPProvider>,
  );
