// The log's script. Everywhere: the animated expand and collapse of the work-item accordions, and
// the keys on the top and bottom bands (on a plan's page the arrow keys go to the previous and
// next plan). On a plan's page: a link to #<item> opens that item. On the work page: the Timeline/Plans toggle, the timeline's order, the plans' filters, and
// item details in a side drawer (desktop) or expanded under the row (phone). Without it the pages
// still work: both views show, a timeline row opens the item on its plan's page, and the
// accordions snap open.
(() =>
{
    const narrow = window.matchMedia("(max-width: 760px)");
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    const closeMs = 160;
    const state = { view: "timeline", selected: null };
    const id = (key) => key.replace("#", "--");
    const itemDetails = (key) => document.getElementById("w-" + id(key));

    // ----- expand and collapse -----

    function fold(element, open, done)
    {
        if (still.matches)
        {
            element.classList.toggle("is-open", open);
            done?.();
            return;
        }
        if (open)
        {
            void element.offsetHeight;
            element.classList.add("is-open");
            done?.();
        }
        else
        {
            element.classList.remove("is-open");
            setTimeout(() =>
            {
                if (!element.classList.contains("is-open")) done?.();
            }, closeMs + 20);
        }
    }

    function setDetails(details, open)
    {
        if (open)
        {
            details.open = true;
            fold(details, true);
        }
        else fold(details, false, () => { details.open = false; });
    }

    for (const details of document.querySelectorAll("details.fold-d"))
    {
        details.querySelector("summary").addEventListener("click", (event) =>
        {
            event.preventDefault();
            setDetails(details, !details.classList.contains("is-open"));
        });
        // Opened some other way (find in page): keep the class in step.
        details.addEventListener("toggle", () => { if (details.open) details.classList.add("is-open"); });
    }

    // ----- the bands' keys -----

    // A band entry follows its key, as on the game's title; Enter only when nothing has focus, so
    // it never steals a focused link's or button's own Enter.
    document.addEventListener("keydown", (event) =>
    {
        if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.target.closest?.("input, textarea, select, [contenteditable]")) return;
        if (event.key === "Enter" && document.activeElement && document.activeElement !== document.body) return;
        const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
        const link = [...document.querySelectorAll(".band a[data-hotkey]")].find((a) => a.dataset.hotkey === key);
        if (!link) return;
        event.preventDefault();
        location.href = link.href;
    });

    // ----- a plan's page -----

    const planNav = document.querySelector(".pnav");
    if (planNav)
    {
        const openFromHash = () =>
        {
            const target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
            if (!target?.matches("details.fold-d")) return;
            setDetails(target, true);
            target.scrollIntoView({ block: "start" });
        };
        window.addEventListener("hashchange", openFromHash);
        openFromHash();

        return;
    }

    // ----- the work page -----

    const controls = document.getElementById("controls");
    const layout = document.querySelector(".layout");
    const drawer = document.getElementById("drawer");
    const timeline = document.getElementById("timeline");
    const plans = document.getElementById("plans");
    if (!controls || !layout || !drawer || !timeline || !plans) return;

    // ----- item details on the timeline -----

    function drawerContent(key)
    {
        const source = itemDetails(key)?.querySelector(".fold-in");

        return source ? source.innerHTML : "";
    }

    function showDrawer(key)
    {
        state.selected = key;
        drawer.innerHTML = drawerContent(key);
        drawer.scrollTop = 0;
        for (const row of timeline.querySelectorAll(".row")) row.setAttribute("aria-current", String(row.dataset.key === key));
    }

    function toggleInline(trigger, key)
    {
        const next = trigger.nextElementSibling;
        if (next?.classList.contains("tl-inner"))
        {
            trigger.setAttribute("aria-expanded", "false");
            fold(next, false, () => next.remove());
            return;
        }
        const panel = document.createElement("div");
        panel.className = "tl-inner fold";
        panel.style.setProperty("--pc", trigger.style.getPropertyValue("--pc") || "var(--cyan)");
        panel.innerHTML = `<div class="fold-in"><div>${drawerContent(key)}</div></div>`;
        trigger.after(panel);
        trigger.setAttribute("aria-expanded", "true");
        fold(panel, true);
    }

    function select(trigger, key)
    {
        if (narrow.matches) toggleInline(trigger, key);
        else showDrawer(key);
    }

    // ----- views -----

    function render()
    {
        timeline.classList.toggle("off", state.view !== "timeline");
        plans.classList.toggle("off", state.view !== "plans");
        for (const button of controls.querySelectorAll("[data-view-btn]")) button.setAttribute("aria-pressed", String(button.dataset.viewBtn === state.view));
        for (const group of controls.querySelectorAll("[data-for]")) group.hidden = group.dataset.for !== state.view;
        const withDrawer = state.view === "timeline";
        layout.classList.toggle("with-drawer", withDrawer);
        drawer.hidden = !withDrawer;
    }

    function goTo(view, key)
    {
        state.view = view;
        render();
        if (view === "plans")
        {
            const details = itemDetails(key);
            if (!details) return;
            details.closest("li").hidden = false;
            details.closest(".card").hidden = false;
            setDetails(details, true);
            details.scrollIntoView({ block: "start" });
        }
        else
        {
            const row = document.getElementById("t-" + id(key));
            if (!row) return;
            row.scrollIntoView({ block: "center" });
            if (narrow.matches) { if (row.getAttribute("aria-expanded") !== "true") toggleInline(row, key); }
            else showDrawer(key);
        }
    }

    controls.addEventListener("click", (event) =>
    {
        const button = event.target.closest("button");
        if (!button) return;
        if (button.dataset.viewBtn)
        {
            state.view = button.dataset.viewBtn;
            render();
        }
        else if (button.dataset.order)
        {
            for (const other of button.parentElement.children) other.setAttribute("aria-pressed", String(other === button));
            const days = [...timeline.querySelectorAll(".day")];
            const ascending = button.dataset.order === "asc";
            days.sort((a, b) => ascending ? a.dataset.day.localeCompare(b.dataset.day) : b.dataset.day.localeCompare(a.dataset.day));
            timeline.prepend(...days);
        }
        else if (button.dataset.filter)
        {
            for (const other of button.parentElement.children) other.setAttribute("aria-pressed", String(other === button));
            const filter = button.dataset.filter;
            const keep = (tone) => filter === "all" || (filter === "done" && tone === "done") || (filter === "shelved" && tone === "shelved") || (filter === "open" && tone !== "done" && tone !== "shelved");
            for (const card of plans.querySelectorAll(".card"))
            {
                let shown = 0;
                for (const li of card.querySelectorAll(".acc > li"))
                {
                    li.hidden = !keep(li.dataset.s);
                    if (!li.hidden) shown++;
                }
                card.hidden = shown === 0;
            }
        }
    });

    document.addEventListener("click", (event) =>
    {
        const target = event.target.closest("[data-goto]");
        if (target)
        {
            event.preventDefault();
            goTo(target.dataset.goto, target.dataset.key);
            return;
        }
        const row = event.target.closest("#timeline [data-key]");
        if (row && !event.metaKey && !event.ctrlKey && !event.shiftKey)
        {
            event.preventDefault();
            select(row, row.dataset.key);
        }
    });

    // Leaving the phone layout folds the inline details away; the drawer takes over.
    narrow.addEventListener("change", () =>
    {
        for (const panel of timeline.querySelectorAll(".tl-inner")) panel.remove();
        for (const row of timeline.querySelectorAll("[aria-expanded]")) row.removeAttribute("aria-expanded");
        if (!narrow.matches && state.selected) showDrawer(state.selected);
    });

    controls.hidden = false;
    render();

    // A link to an item (#t-… on the timeline, #w-… in the plans) opens it.
    const hash = decodeURIComponent(location.hash.slice(1));
    const match = /^([tw])-(.+)--(.+)$/.exec(hash);
    if (match) goTo(match[1] === "t" ? "timeline" : "plans", match[2] + "#" + match[3]);
})();
