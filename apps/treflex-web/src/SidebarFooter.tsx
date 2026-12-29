import Environment from "./Environment";
import { HostPressureWarning } from "./HostPressureWarning";
import { CircleDot, GitPullRequestArrow, Settings } from "./icons";
import type { INavigationEntry } from "./navigationEntries";
import { ProviderUpdatePill, UpdateProvidersButton } from "./ProviderUpdateViews";
import { ThreadUndoNotice } from "./ThreadUndoNotice";
import {
  SidebarFooter as Footer,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "./ui/Sidebar";
import { useSidebarSheet } from "./viewport";
import { issuesOn, openView } from "./Settings";
import { Show } from "solid-js";
import { useDispatch, useEntity, useProvider, useSelect } from "treflex-solid";

export function SidebarFooter() {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const environmentState = useEntity(environment);
  const environmentIssuesOn = useSelect(issuesOn, environment);
  const sidebar = useSidebarSheet();
  const shows = (id: INavigationEntry["Id"]) =>
    !environmentState().Local.Preferences.HiddenNavigation.includes(id);
  return (
    <Footer>
      <ProviderUpdatePill
        onOpen={() => {
          sidebar.setOpen(false);
          void dispatch(openView, environment, { Kind: "settings", Page: "providers" });
        }}
      />
      <SidebarMenu layout="row">
        <SidebarMenuItem class="shrink-0">
          <SidebarMenuButton
            size="icon"
            isActive={environmentState().Local.View?.Kind === "settings"}
            aria-current={environmentState().Local.View?.Kind === "settings" ? "page" : undefined}
            aria-label="Settings"
            data-tip="Settings"
            onClick={() => {
              sidebar.setOpen(false);
              void dispatch(openView, environment, { Kind: "settings", Page: "general" });
            }}
          >
            <Settings />
          </SidebarMenuButton>
        </SidebarMenuItem>
        <Show when={shows("pullRequests")}>
          <SidebarMenuItem class="shrink-0">
            <SidebarMenuButton
              size="icon"
              isActive={environmentState().Local.View?.Kind === "pulls"}
              aria-current={environmentState().Local.View?.Kind === "pulls" ? "page" : undefined}
              aria-label="Pull requests"
              data-tip="Pull requests"
              onClick={() => {
                sidebar.setOpen(false);
                void dispatch(openView, environment, { Kind: "pulls", Selected: null });
              }}
            >
              <GitPullRequestArrow />
            </SidebarMenuButton>
          </SidebarMenuItem>
        </Show>
        <Show when={environmentIssuesOn() && shows("issues")}>
          <SidebarMenuItem class="shrink-0">
            <SidebarMenuButton
              size="icon"
              isActive={environmentState().Local.View?.Kind === "issues"}
              aria-current={environmentState().Local.View?.Kind === "issues" ? "page" : undefined}
              aria-label="Issues"
              data-tip="Issues"
              onClick={() => {
                sidebar.setOpen(false);
                void dispatch(openView, environment, { Kind: "issues", Selected: null });
              }}
            >
              <CircleDot />
            </SidebarMenuButton>
          </SidebarMenuItem>
        </Show>
        <ThreadUndoNotice />
        <UpdateProvidersButton />
        <HostPressureWarning class="ml-auto shrink-0 [.ml-auto+&]:ml-0" />
      </SidebarMenu>
    </Footer>
  );
}
