import Environment from "./Environment";
import { HostPressureWarning } from "./HostPressureWarning";
import { GitPullRequestArrow, Settings } from "./icons";
import { ProviderUpdatePill, UpdateProvidersButton } from "./ProviderUpdateViews";
import { ThreadUndoNotice } from "./ThreadUndoNotice";
import {
  SidebarFooter as Footer,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "./ui/Sidebar";
import { useSidebarSheet } from "./viewport";
import { openView } from "./Settings";
import { useDispatch, useEntity, useProvider } from "treflex-solid";

export function SidebarFooter() {
  const environment = useProvider(Environment);
  const dispatch = useDispatch();
  const environmentState = useEntity(environment);
  const sidebar = useSidebarSheet();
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
        <ThreadUndoNotice />
        <UpdateProvidersButton />
        <HostPressureWarning class="ml-auto shrink-0 [.ml-auto+&]:ml-0" />
      </SidebarMenu>
    </Footer>
  );
}
