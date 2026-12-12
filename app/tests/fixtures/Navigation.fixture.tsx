import { mount, signal } from "nsh";
import { SearchList } from "../../components/SearchList";
import { SidebarNav } from "../../components/SidebarNav";
import * as data from "../../gallery/data";
import { Harness, log } from "./Log";

const active = signal<string | null>(null);

mount(() => (
  <Harness>
    <SidebarNav
      workspace={{ name: "cutiepi", monogram: "C" }}
      workspaceMenu={data.sidebarMenu}
      onWorkspaceAction={(key) => log(`workspace:${key}`)}
      navItems={data.sidebarNav}
      activeNav="home"
      onNavigate={(key) => log(`nav:${key}`)}
      groupRows={data.scheduled}
      activeRow={active()}
      labels={{ group: "Scheduled" }}
      onPick={(id) => {
        active.set(id);
        log(`pick:${id}`);
      }}
      onCollapsedChange={(c) => log(`collapsed:${c}`)}
    />
    <SearchList
      items={data.searchItems}
      labels={{ placeholder: "Search actions", ariaLabel: "Search actions", emptyTitle: "No results found", emptyHint: "Adjust your search" }}
      onSelect={(item) => log(`search:${item}`)}
    />
  </Harness>
));
