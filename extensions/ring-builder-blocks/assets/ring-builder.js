(() => {
  if (customElements.get("ring-builder")) return;

  const PARAMS = ["rb_start", "rb_step", "rb_item", "rb_setting", "rb_variant", "rb_stone", "rb_size"];
  const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ESCAPES[c]);
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const sized = (url, width) => {
    // Only Shopify's own images can be resized from the address
    if (!url || !/cdn\.shopify\.com|\/cdn\/shop\//.test(url)) return url;
    const link = new URL(url, location.href);
    link.searchParams.set("width", width);
    return link.href;
  };
  const gem = (shape) => `<svg class="rb-gem" aria-hidden="true"><use href="#rb-gem-${esc(shape)}"></use></svg>`;
  const icon = (shape) => `<svg class="rb-icon" aria-hidden="true"><use href="#rb-icon-${esc(shape)}"></use></svg>`;
  const isSize = (name) => /size/i.test(name);

  class RingBuilder extends HTMLElement {
    connectedCallback() {
      if (this.ready) return;
      this.ready = true;
      this.config = JSON.parse(this.querySelector("[data-config]").textContent);
      this.config.sizes = this.config.sizes.map((size) => size.trim()).filter(Boolean);
      this.stepsElement = this.querySelector("[data-steps]");
      this.viewElement = this.querySelector("[data-view]");
      this.statusElement = this.querySelector("[data-status]");
      this.products = new Map();
      this.rate = Number(window.Shopify?.currency?.rate) || 1;
      this.resetFilters("setting");
      this.resetFilters("stone");
      if (!this.listening) {
        this.listening = true;
        this.addEventListener("click", (event) => this.onClick(event));
        this.addEventListener("change", (event) => this.onChange(event));
      }
      this.onPopState = () => this.route(true);
      window.addEventListener("popstate", this.onPopState);
      this.route(false);
    }

    disconnectedCallback() {
      window.removeEventListener("popstate", this.onPopState);
      this.ready = false;
    }

    /* ---------- text, money and data ---------- */

    t(key, values = {}) {
      return Object.entries(values).reduce(
        (text, [name, value]) => text.replaceAll(`[${name}]`, () => value),
        this.config.text[key] ?? key,
      );
    }

    shape(name) {
      return this.t(`shape_${name}`);
    }

    stoneName(stone) {
      return this.t("stone_name", { carat: stone.carat.toFixed(2), shape: this.shape(stone.shape) });
    }

    grade(stone) {
      return [stone.color, stone.clarity, stone.cut, this.t(`origin_${stone.origin}`)].filter(Boolean);
    }

    // `cents` is in the shopper's currency, like Shopify's own product data.
    money(cents) {
      const format = (decimals, thousands, point) => {
        const [whole, fraction] = (cents / 100).toFixed(decimals).split(".");
        // Rupees are grouped as 1,25,000
        const groups = this.config.currency === "INR" && thousands === ","
          ? /(\d)(?=(\d\d)+\d$)/g
          : /\B(?=(\d{3})+(?!\d))/g;
        const grouped = whole.replace(groups, groups.source.startsWith("(") ? `$1${thousands}` : thousands);
        return grouped + (fraction ? point + fraction : "");
      };
      const formats = {
        amount: () => format(2, ",", "."),
        amount_no_decimals: () => format(0, ",", "."),
        amount_with_comma_separator: () => format(2, ".", ","),
        amount_no_decimals_with_comma_separator: () => format(0, ".", ","),
        amount_with_apostrophe_separator: () => format(2, "'", "."),
        amount_with_space_separator: () => format(2, " ", ","),
        amount_no_decimals_with_space_separator: () => format(0, " ", ","),
        amount_with_period_and_space_separator: () => format(2, " ", "."),
      };
      const html = this.config.moneyFormat.replace(/\{\{\s*(\w+)\s*\}\}/, (_, key) => (formats[key] || formats.amount)());
      return esc(new DOMParser().parseFromString(html, "text/html").body.textContent);
    }

    // App prices are in the store's own currency.
    cents(price) {
      return Math.round(price * this.rate * 100);
    }

    async get(path, query = {}) {
      const params = new URLSearchParams(
        Object.entries(query).filter(([, value]) => value !== null && value !== undefined && value !== "" && value.length !== 0),
      );
      const response = await fetch(`${this.config.proxy.replace(/\/$/, "")}/${path}?${params}`, { headers: { Accept: "application/json" } });
      if (!response.ok) throw new Error(`${path}: ${response.status}`);
      return response.json();
    }

    get root() {
      return this.config.root.endsWith("/") ? this.config.root : `${this.config.root}/`;
    }

    async loadProduct(handle) {
      if (!this.products.has(handle)) {
        const response = await fetch(`${this.root}products/${encodeURIComponent(handle)}.js`);
        if (!response.ok) throw new Error(`Product ${handle}: ${response.status}`);
        this.products.set(handle, await response.json());
      }
      return this.products.get(handle);
    }

    // The server checks this again before anything is added to the cart.
    fits(setting, stone) {
      return setting.shapes.includes(stone.shape) && stone.carat >= setting.minCarat && stone.carat <= setting.maxCarat;
    }

    needsSize(product) {
      return this.config.sizes.length > 0 && !product.options.some((option) => isSize(option.name));
    }

    // Photos of the chosen metal colour: the variant's own photo if it has one,
    // otherwise the colour named in each photo's alt text.
    photos(product, variant, options) {
      const all = (product.media || []).filter((media) => media.media_type === "image" && media.src);
      if (!all.length) return { main: product.featured_image, images: product.images || [] };
      const metals = ["rose", "white", "yellow", "silver", "platinum"];
      const named = (text) => metals.find((metal) => String(text ?? "").toLowerCase().includes(metal)) || null;
      const wanted = options.map(named).find(Boolean) || null;
      const own = wanted ? all.filter((media) => named(media.alt) === wanted) : [];
      const images = (own.length ? [...own, ...all.filter((media) => !named(media.alt))] : all).map((media) => media.src);
      return { main: variant?.featured_image?.src || images[0], images };
    }

    /* ---------- routing: every choice lives in the address, so Back, refresh and sharing all work ---------- */

    get start() {
      const asked = new URLSearchParams(location.search).get("rb_start");
      if (["setting", "stone"].includes(asked)) return asked;
      return ["setting", "stone"].includes(this.config.start) ? this.config.start : null;
    }

    get order() {
      return this.start === "stone" ? ["stone", "setting", "complete"] : ["setting", "stone", "complete"];
    }

    go(changes) {
      const url = new URL(location.href);
      Object.entries(changes).forEach(([key, value]) => {
        if (value === null || value === undefined) url.searchParams.delete(key);
        else url.searchParams.set(key, value);
      });
      history.pushState({}, "", url);
      return this.route(true);
    }

    async route(moveFocus) {
      const query = new URLSearchParams(location.search);
      const [, step, item, settingHandle, variantId, stoneId, size] = PARAMS.map((key) => query.get(key));
      const token = (this.token = Symbol("route"));
      const isOld = () => token !== this.token;
      this.viewElement.setAttribute("aria-busy", "true");

      try {
        if (!this.start && !settingHandle && !stoneId) {
          this.step = "start";
          this.stepsElement.hidden = true;
          this.renderStart();
        } else {
          const chosen = settingHandle || stoneId
            ? await this.get("choices", { setting: settingHandle, stone: stoneId })
            : { setting: null, stone: null };
          let setting = null;
          if (chosen.setting && variantId) {
            const product = await this.loadProduct(chosen.setting.handle);
            const variant = product.variants.find((entry) => String(entry.id) === variantId && entry.available);
            const needsSize = this.needsSize(product);
            if (variant && (!needsSize || this.config.sizes.includes(size)))
              setting = { ...chosen.setting, product, variant, size: needsSize ? size : null };
          }
          if (isOld()) return;
          this.setting = setting;
          this.stone = chosen.stone;

          this.step = this.order.includes(step) ? step : this.order[0];
          if (this.step === "complete" && !(setting && this.stone))
            this.step = this.order.find((name) => name !== "complete" && !this[name]);
          this.stepsElement.hidden = false;
          this.renderSteps();

          if (this.step === "complete") this.renderComplete();
          else if (item && this.step === "setting") await this.openSetting(item, isOld);
          else if (item) await this.openStone(item, isOld);
          else await this.showList(this.step, isOld);
        }
        if (isOld()) return;
      } catch (error) {
        if (isOld()) return;
        console.error("[ring-builder]", error);
        this.viewElement.innerHTML = `<div class="rb-empty"><p>${esc(this.t("error_load"))}</p>
          <button type="button" class="rb-button rb-button--plain" data-action="retry">${esc(this.t("retry"))}</button></div>`;
      }
      this.viewElement.removeAttribute("aria-busy");
      if (moveFocus) {
        this.viewElement.querySelector("[data-title]")?.focus({ preventScroll: true });
        (this.stepsElement.hidden ? this : this.stepsElement).scrollIntoView({ block: "start" });
      }
    }

    async openSetting(handle, isOld) {
      const [{ setting }, product] = await Promise.all([
        this.get("choices", { setting: handle }),
        this.loadProduct(handle),
      ]);
      if (isOld()) return;
      if (!setting) {
        await this.showList("setting", isOld);
        this.announce(this.t("error_setting_gone"));
        return;
      }
      this.openItem = { setting, product };
      this.renderSettingDetail();
    }

    async openStone(id, isOld) {
      const { stone } = await this.get("choices", { stone: id });
      if (isOld()) return;
      if (stone) this.renderStoneDetail(stone);
      else {
        await this.showList("stone", isOld);
        this.announce(this.t("error_stone_gone"));
      }
    }

    announce(message) {
      this.statusElement.textContent = message;
    }

    /* ---------- where to start ---------- */

    renderStart() {
      const card = (name) => `<button type="button" data-action="start" data-value="${name}">
        ${name === "setting" ? '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true"><circle cx="24" cy="30" r="14"/><circle cx="24" cy="30" r="11.5"/><path d="M18 8h12l4 4.5L24 21 14 12.5zM14 12.5h20M20.5 12.5 24 21l3.5-8.5"/></svg>' : gem("round")}
        <strong>${esc(this.t(`start_${name}`))}</strong><span class="rb-muted">${esc(this.t(`start_${name}_text`))}</span></button>`;
      this.viewElement.innerHTML = `<h3 class="rb-h2 rb-title" tabindex="-1" data-title>${esc(this.t("start_title"))}</h3>
        <div class="rb-start">${card("setting")}${card("stone")}</div>`;
    }

    /* ---------- step bar ---------- */

    renderSteps() {
      const isLocked = !(this.setting && this.stone);
      this.stepsElement.innerHTML = `<ol>${this.order.map((name, index) => {
        const chosen = name === "complete" ? null : this[name];
        const isCurrent = this.step === name;
        const title = !chosen ? this.t(`step_${name}`) : name === "setting" ? chosen.title : this.stoneName(chosen);
        let detail = esc(this.t(`hint_${name}`));
        if (chosen) detail = `${this.money(name === "setting" ? chosen.variant.price : this.cents(chosen.price))}<span class="rb-step__change"> &middot; ${esc(this.t("change"))}</span>`;
        else if (name === "complete" && !isLocked) detail = this.money(this.setting.variant.price + this.cents(this.stone.price));
        return `<li class="rb-step${isCurrent ? " is-current" : ""}${chosen ? " is-chosen" : ""}">
          <button type="button" data-action="step" data-step="${name}" ${isCurrent ? 'aria-current="step"' : ""} ${name === "complete" && isLocked ? "disabled" : ""}>
            <span class="rb-step__number">${index + 1}</span>
            <span class="rb-step__text"><span class="rb-step__title">${esc(title)}</span><span class="rb-step__detail">${detail}</span></span>
          </button></li>`;
      }).join("")}</ol>`;
    }

    /* ---------- lists ---------- */

    resetFilters(kind) {
      this.filters ??= {};
      const sort = this.filters[kind]?.sort;
      this.filters[kind] = kind === "setting"
        ? { shape: null, sort: sort ?? "featured", page: 1 }
        : { shape: null, sort: sort ?? "price-asc", page: 1, color: [], clarity: [], cut: [], origin: [], caratMin: null, caratMax: null, priceMin: null, priceMax: null };
    }

    async loadList(kind) {
      const filter = this.filters[kind];
      if (kind === "setting")
        return this.get("settings", { stone: this.stone?.id, shape: filter.shape, sort: filter.sort, page: filter.page });
      const price = (value) => (value === null ? null : value / this.rate);
      return this.get("stones", {
        setting: this.setting?.handle, shape: filter.shape, color: filter.color, clarity: filter.clarity, cut: filter.cut, origin: filter.origin,
        caratMin: filter.caratMin, caratMax: filter.caratMax, priceMin: price(filter.priceMin), priceMax: price(filter.priceMax),
        sort: filter.sort, page: filter.page,
      });
    }

    async showList(kind, isOld = () => false) {
      this.filters[kind].page = 1;
      const list = await this.loadList(kind);
      if (isOld()) return;
      // A shape picked earlier may not suit the new choice
      const shapes = kind === "setting" ? list.shapes : list.facets.shape;
      if (this.filters[kind].shape && !shapes.includes(this.filters[kind].shape)) {
        this.filters[kind].shape = null;
        await this.showList(kind, isOld);
        return;
      }
      this.list = list;
      if (kind === "setting") this.renderSettings();
      else this.renderStones();
    }

    // Loads the list again after a filter changed, and puts the focus back.
    async refresh(selector) {
      const kind = this.step;
      const token = (this.token = Symbol("list"));
      this.viewElement.setAttribute("aria-busy", "true");
      try {
        await this.showList(kind, () => token !== this.token);
      } catch (error) {
        console.error("[ring-builder]", error);
        if (token === this.token) this.announce(this.t("error_load"));
      }
      if (token !== this.token) return;
      this.viewElement.removeAttribute("aria-busy");
      this.viewElement.querySelector(selector)?.focus({ preventScroll: true });
      this.announce(this.count(kind, this.list.total));
    }

    async showMore() {
      const kind = this.step;
      const token = this.token;
      const grid = this.viewElement.querySelector(".rb-grid");
      const button = this.viewElement.querySelector('[data-action="more"]');
      const shown = grid.children.length;
      button.setAttribute("aria-busy", "true");
      this.filters[kind].page += 1;
      try {
        const next = await this.loadList(kind);
        if (token !== this.token) return;
        grid.insertAdjacentHTML("beforeend", next.items.map((item) => (kind === "setting" ? this.settingCard(item) : this.stoneCard(item))).join(""));
        if (!next.more) button.parentElement.remove();
        grid.children[shown]?.querySelector("button")?.focus({ preventScroll: true });
      } catch (error) {
        console.error("[ring-builder]", error);
        this.filters[kind].page -= 1;
        this.announce(this.t("error_load"));
      } finally {
        button.removeAttribute("aria-busy");
      }
    }

    count(kind, total) {
      const name = kind === "setting" ? "setting" : "stone";
      return total === 1 ? this.t(`count_${name}`) : this.t(`count_${name}s`, { count: total.toLocaleString() });
    }

    shapeRow(kind, shapes) {
      if (shapes.length < 2) return "";
      const active = this.filters[kind].shape;
      return `<div class="rb-shapes" role="group" aria-label="${esc(this.t("shape"))}">${shapes.map((shape) => `
        <button type="button" class="rb-shape" data-action="shape" data-value="${shape}" aria-pressed="${active === shape}">
          ${icon(shape)}<span>${esc(this.shape(shape))}</span></button>`).join("")}</div>`;
    }

    toolbar(kind, total) {
      const sorts = kind === "setting" ? ["featured", "price-asc", "price-desc"] : ["price-asc", "price-desc", "carat-asc", "carat-desc"];
      return `<div class="rb-toolbar"><p class="rb-muted">${esc(this.count(kind, total))}</p>
        <label class="rb-sort"><span>${esc(this.t("sort_by"))}</span><select data-filter="sort">
          ${sorts.map((value) => `<option value="${value}" ${this.filters[kind].sort === value ? "selected" : ""}>${esc(this.t(`sort_${value.replace("-", "_")}`))}</option>`).join("")}
        </select></label></div>`;
    }

    grid(cards) {
      const more = this.list.more
        ? `<div class="rb-more"><button type="button" class="rb-button rb-button--plain" data-action="more">${esc(this.t("show_more"))}</button></div>` : "";
      return `<ul class="rb-grid">${cards.join("")}</ul>${more}${this.approximate()}`;
    }

    approximate() {
      return this.config.currency === this.config.shopCurrency ? ""
        : `<p class="rb-muted rb-small">${esc(this.t("approximate", { currency: this.config.shopCurrency }))}</p>`;
    }

    empty(message, button = "") {
      const note = this.config.designMode && !button ? `<p class="rb-note">${esc(this.t("editor_note"))}</p>` : "";
      return `<div class="rb-empty"><p>${esc(message)}</p>${note}${button}</div>`;
    }

    plainButton(action, label, extra = "") {
      return `<button type="button" class="rb-button rb-button--plain" data-action="${action}" ${extra}>${esc(label)}</button>`;
    }

    settingCard(setting) {
      const price = this.money(this.cents(setting.price));
      return `<li><button type="button" class="rb-card" data-action="open" data-item="${esc(setting.handle)}">
        <span class="rb-card__media">
          ${setting.image ? `<img src="${esc(sized(setting.image, 600))}" alt="" loading="lazy" width="600" height="600">` : ""}
          ${setting.image2 ? `<img class="rb-card__hover" src="${esc(sized(setting.image2, 600))}" alt="" loading="lazy" width="600" height="600">` : ""}
        </span>
        <span class="rb-card__title">${esc(setting.title)}</span>
        <span class="rb-card__price">${setting.varies ? esc(this.t("from", { price: "\u0000" })).replace("\u0000", () => price) : price}</span>
      </button></li>`;
    }

    renderSettings() {
      const { items, total, shapes } = this.list;
      let body;
      if (items.length) body = this.grid(items.map((item) => this.settingCard(item)));
      else if (this.stone) body = this.empty(this.t("no_settings_fit"), this.plainButton("step", this.t("choose_another_stone"), 'data-step="stone"'));
      else if (this.filters.setting.shape) body = this.empty(this.t("no_settings_shape"), this.plainButton("reset", this.t("show_all")));
      else body = this.empty(this.t("empty_settings"));
      this.viewElement.innerHTML = `
        <h3 class="rb-h2 rb-title" tabindex="-1" data-title>${esc(this.stone ? this.t("settings_for", { name: this.stoneName(this.stone) }) : this.t("choose_setting"))}</h3>
        ${this.stone ? "" : this.shapeRow("setting", shapes)}${items.length ? this.toolbar("setting", total) : ""}${body}`;
    }

    stoneMedia(stone, width = 600) {
      return stone.image
        ? `<img src="${esc(sized(stone.image, width))}" alt="" loading="lazy" width="600" height="600">`
        : gem(stone.shape);
    }

    stoneCard(stone) {
      return `<li><button type="button" class="rb-card" data-action="open" data-item="${stone.id}">
        <span class="rb-card__media rb-card__media--stone">${this.stoneMedia(stone)}</span>
        <span class="rb-card__title">${esc(this.stoneName(stone))}</span>
        <span class="rb-card__specs">${esc(this.grade(stone).join(" \u00b7 "))}</span>
        <span class="rb-card__price">${this.money(this.cents(stone.price))}</span>
      </button></li>`;
    }

    renderStones() {
      const { items, total, facets } = this.list;
      const filter = this.filters.stone;
      const chips = (key, label = (value) => value) => (facets[key].length < 2 ? "" : `
        <div class="rb-filter" role="group" aria-label="${esc(this.t(key))}"><span class="rb-filter__label">${esc(this.t(key))}</span>
          <div class="rb-chips rb-chips--sm">${facets[key].map((value) => `<button type="button" class="rb-chip" data-action="toggle" data-key="${key}" data-value="${esc(value)}" aria-pressed="${filter[key].includes(value)}">${esc(label(value))}</button>`).join("")}</div></div>`);
      const range = (key, step, [low, high]) => `
        <div class="rb-filter" role="group" aria-label="${esc(this.t(key))}"><span class="rb-filter__label">${esc(this.t(key))}</span>
          <div class="rb-range">${[["Min", low], ["Max", high]].map(([end, bound]) => `
            <input type="number" inputmode="decimal" min="0" step="${step}" data-filter="${key}${end}" aria-label="${esc(`${this.t(key)} ${this.t(end.toLowerCase())}`)}" placeholder="${esc(this.t(end.toLowerCase()))} ${bound}" value="${filter[`${key}${end}`] ?? ""}">`).join('<span aria-hidden="true">\u2013</span>')}</div></div>`;
      const active = ["color", "clarity", "cut", "origin"].reduce((sum, key) => sum + filter[key].length, 0)
        + ["caratMin", "caratMax", "priceMin", "priceMax"].filter((key) => filter[key] !== null).length;
      const isOpen = this.querySelector(".rb-filters")?.open ?? window.matchMedia("(min-width: 700px)").matches;
      const any = facets.shape.length > 0;

      let body;
      if (items.length) body = this.grid(items.map((item) => this.stoneCard(item)));
      else if (any) body = this.empty(this.t("no_stones_match"), this.plainButton("reset", this.t("clear_filters")));
      else if (this.setting) body = this.empty(this.t("no_stones_fit"), this.plainButton("step", this.t("choose_another_setting"), 'data-step="setting"'));
      else body = this.empty(this.t("empty_stones"));

      const prices = facets.price.map((price) => (price === null ? 0 : price * this.rate));
      this.viewElement.innerHTML = `
        <h3 class="rb-h2 rb-title" tabindex="-1" data-title>${esc(this.setting ? this.t("stones_for", { name: this.setting.title }) : this.t("choose_stone"))}</h3>
        ${this.shapeRow("stone", facets.shape)}
        ${any ? `<details class="rb-filters" ${isOpen ? "open" : ""}><summary>${esc(this.t("filters"))}${active ? ` (${active})` : ""}</summary>
          <div class="rb-filters__grid">
            ${range("carat", "0.01", facets.carat)}${range("price", "1", [Math.floor(prices[0]), Math.ceil(prices[1])])}
            ${chips("origin", (value) => this.t(`origin_${value}`))}${chips("color")}${chips("clarity")}${chips("cut")}
            ${active ? `<button type="button" class="rb-clear" data-action="reset">${esc(this.t("clear_filters"))}</button>` : ""}
          </div></details>${this.toolbar("stone", total)}` : ""}${body}`;
    }

    /* ---------- one setting ---------- */

    renderSettingDetail() {
      const { setting, product } = this.openItem;
      if (this.draft?.handle !== setting.handle) {
        const current = this.setting?.handle === setting.handle ? this.setting : null;
        const first = product.variants.find((variant) => variant.available) || product.variants[0];
        this.draft = {
          handle: setting.handle, image: null, size: current?.size ?? null,
          // Never picks a ring size for the shopper: a wrong size is an expensive mistake.
          options: product.options.map((option, index) => {
            if (current) return current.variant.options[index];
            return isSize(option.name) && option.values.length > 1 ? null : first.options[index];
          }),
        };
      }
      const { options } = this.draft;
      const matches = (variant) => options.every((value, index) => value === null || variant.options[index] === value);
      const variant = options.includes(null) ? null : product.variants.find(matches) || null;
      const priced = variant || product.variants.find((entry) => entry.available && matches(entry)) || product.variants[0];
      const needsSize = this.needsSize(product);
      const missing = product.options.find((_, index) => options[index] === null)?.name || (needsSize && !this.draft.size ? this.t("ring_size") : "");
      const guide = this.config.sizeGuide ? `<a href="${esc(this.config.sizeGuide)}" target="_blank" rel="noopener">${esc(this.t("size_guide"))}</a>` : "";
      const photos = this.photos(product, priced, options);
      const main = this.draft.image || photos.main;
      const images = photos.images.slice(0, 12);
      const path = (url) => String(url).replace(/^https?:/, "").split("?")[0];
      const canBuy = variant?.available && !missing;
      let label = this.t("sold_out");
      if (missing) label = this.t("select_option", { name: missing.toLowerCase() });
      else if (canBuy) label = this.t("choose_this_setting");

      this.viewElement.innerHTML = `
        <button type="button" class="rb-back" data-action="back">${esc(this.t("all_settings"))}</button>
        <div class="rb-detail">
          <div class="rb-gallery">
            <div class="rb-gallery__main">${main ? `<img src="${esc(sized(main, 1100))}" alt="${esc(product.title)}" width="1100" height="1100">` : ""}</div>
            ${images.length > 1 ? `<div class="rb-thumbs">${images.map((image, index) => `
              <button type="button" data-action="image" data-value="${esc(image)}" aria-label="${esc(this.t("show_image", { number: index + 1 }))}" aria-pressed="${path(image) === path(main)}">
                <img src="${esc(sized(image, 160))}" alt="" width="160" height="160" loading="lazy"></button>`).join("")}</div>` : ""}
          </div>
          <div class="rb-info">
            <h3 class="rb-h2 rb-title" tabindex="-1" data-title>${esc(product.title)}</h3>
            <p class="rb-price">${this.money(priced.price)}${priced.compare_at_price > priced.price ? ` <s class="rb-muted">${this.money(priced.compare_at_price)}</s>` : ""}</p>
            <p class="rb-muted">${esc(this.t("fits", { shapes: setting.shapes.map((shape) => this.shape(shape)).join(", "), min: setting.minCarat, max: setting.maxCarat }))}</p>
            ${product.options.map((option, index) => (option.values.length === 1 && option.values[0] === "Default Title" ? "" : `
              <fieldset class="rb-option">
                <legend><span>${esc(option.name)}</span>${options[index] ? ` <span class="rb-muted">${esc(options[index])}</span>` : ""} ${isSize(option.name) ? guide : ""}</legend>
                <div class="rb-chips">${option.values.map((value) => {
                  const possible = product.variants.some((entry) => entry.available && entry.options[index] === value && options.every((selected, i) => i === index || selected === null || entry.options[i] === selected));
                  return `<button type="button" class="rb-chip" data-action="option" data-index="${index}" data-value="${esc(value)}" aria-pressed="${options[index] === value}" ${possible ? "" : "data-unavailable"}>${this.swatch(value)}${esc(value)}</button>`;
                }).join("")}</div>
              </fieldset>`)).join("")}
            ${needsSize ? `<fieldset class="rb-option">
              <legend><span>${esc(this.t("ring_size"))}</span>${this.draft.size ? ` <span class="rb-muted">${esc(this.draft.size)}</span>` : ""} ${guide}</legend>
              <div class="rb-chips">${this.config.sizes.map((value) => `<button type="button" class="rb-chip" data-action="size" data-value="${esc(value)}" aria-pressed="${this.draft.size === value}">${esc(value)}</button>`).join("")}</div>
            </fieldset>` : ""}
            <p class="rb-error" role="alert" data-error></p>
            <button type="button" class="rb-button rb-button--full" data-action="choose-setting" data-variant="${canBuy ? variant.id : ""}" data-missing="${esc(missing)}">${esc(label)}</button>
          </div>
        </div>`;
    }

    swatch(value) {
      const colors = { rose: "#e3b5a0", white: "#e2e4e5", yellow: "#e2c275", platinum: "#d3d7da" };
      const match = Object.keys(colors).find((name) => value.toLowerCase().includes(name));
      return match ? `<i class="rb-swatch" style="background:${colors[match]}"></i>` : "";
    }

    /* ---------- one diamond ---------- */

    renderStoneDetail(stone) {
      const specs = [
        ["shape", this.shape(stone.shape)], ["carat", stone.carat.toFixed(2)], ["color", stone.color], ["clarity", stone.clarity], ["cut", stone.cut],
        ["origin", this.t(`origin_${stone.origin}`)], ["certificate", [stone.lab, stone.certificate].filter(Boolean).join(" ")],
        ["availability", this.t(stone.madeToOrder ? "made_to_order" : "in_stock")],
      ].filter(([, value]) => value);
      this.viewElement.innerHTML = `
        <button type="button" class="rb-back" data-action="back">${esc(this.t("all_stones"))}</button>
        <div class="rb-detail">
          <div class="rb-gallery"><div class="rb-gallery__main rb-gallery__main--stone">${this.stoneMedia(stone, 1100)}</div></div>
          <div class="rb-info">
            <h3 class="rb-h2 rb-title" tabindex="-1" data-title>${esc(this.t("stone_title", { name: this.stoneName(stone) }))}</h3>
            <p class="rb-price">${this.money(this.cents(stone.price))}</p>
            <dl class="rb-specs">${specs.map(([key, value]) => `<div><dt>${esc(this.t(key))}</dt><dd>${esc(value)}</dd></div>`).join("")}</dl>
            ${/^https:/.test(stone.certificateUrl) ? `<p><a class="rb-link" href="${esc(stone.certificateUrl)}" target="_blank" rel="noopener">${esc(this.t("view_certificate"))}</a></p>` : ""}
            <button type="button" class="rb-button rb-button--full" data-action="choose-stone">${esc(this.t("choose_this_stone"))}</button>
            ${this.approximate()}
          </div>
        </div>`;
      this.openItem = { stone };
    }

    /* ---------- the complete ring ---------- */

    renderComplete() {
      const { setting, stone } = this;
      const fits = this.fits(setting, stone);
      const image = this.photos(setting.product, setting.variant, setting.variant.options).main;
      const details = setting.product.options
        .map((option, index) => [option.name, setting.variant.options[index]])
        .filter(([, value]) => value !== "Default Title")
        .map(([name, value]) => `${name}: ${value}`);
      if (setting.size) details.push(`${this.t("ring_size")}: ${setting.size}`);
      const line = (step, media, title, facts, cents) => `
        <div class="rb-line"><div class="rb-line__media">${media}</div>
          <div class="rb-line__text"><h4 class="rb-h3">${esc(title)}</h4><p class="rb-muted">${facts.map(esc).join("<br>")}</p>
            <button type="button" class="rb-link" data-action="step" data-step="${step}">${esc(this.t(`change_${step}`))}</button></div>
          <p class="rb-line__price">${this.money(cents)}</p></div>`;
      const stoneCents = this.cents(stone.price);
      const photo = (width) => (image ? `<img src="${esc(sized(image, width))}" alt="${width > 500 ? esc(setting.title) : ""}" width="${width}" height="${width}">` : "");

      this.viewElement.innerHTML = `
        <div class="rb-detail">
          <div class="rb-gallery"><div class="rb-gallery__main">${photo(1100)}
            <div class="rb-inset">${this.stoneMedia(stone, 300)}<span>${esc(this.stoneName(stone))}</span></div></div></div>
          <div class="rb-info">
            <h3 class="rb-h2 rb-title" tabindex="-1" data-title>${esc(this.t("your_ring"))}</h3>
            ${line("setting", photo(200), setting.title, details, setting.variant.price)}
            ${line("stone", this.stoneMedia(stone, 200), this.t("stone_title", { name: this.stoneName(stone) }), [this.grade(stone).join(" \u00b7 ")], stoneCents)}
            ${this.breakdown()}
            <div class="rb-total"><span>${esc(this.t("total"))}</span><strong>${this.money(setting.variant.price + stoneCents)}</strong></div>
            <p class="rb-error" role="alert" data-error>${fits ? "" : esc(this.t("error_no_fit"))}</p>
            <button type="button" class="rb-button rb-button--full" data-action="add" ${fits ? "" : "disabled"}>${esc(this.t("add"))}</button>
            <p class="rb-muted rb-small">${esc(this.t("add_note"))}</p>
            ${this.approximate()}
          </div>
        </div>`;
    }

    // Only when it matches the price on screen exactly.
    breakdown() {
      const { breakdowns, variant } = this.setting;
      const rows = breakdowns?.[variant.id];
      if (!rows || this.config.currency !== this.config.shopCurrency) return "";
      const total = rows.reduce((sum, row) => sum + Math.round(row.amount * 100), 0);
      if (total !== variant.price) return "";
      const label = (row) => (row.key === "metal" ? this.t("row_metal", { metal: row.label, weight: row.weight }) : this.t(`row_${row.key}`));
      return `<details class="rb-breakdown"><summary>${esc(this.t("breakdown"))}</summary>
        <dl class="rb-specs">${rows.map((row) => `<div><dt>${esc(label(row))}</dt><dd>${this.money(Math.round(row.amount * 100))}</dd></div>`).join("")}</dl></details>`;
    }

    async addToCart(button) {
      if (this.adding) return;
      this.adding = true;
      const { setting, stone } = this;
      const fail = (message) => {
        const element = this.querySelector("[data-error]");
        if (element) element.textContent = message;
      };
      fail("");
      button.setAttribute("aria-busy", "true");
      button.textContent = this.t("adding");
      let leaving = false;
      try {
        const prepared = await fetch(`${this.config.proxy.replace(/\/$/, "")}/prepare`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ setting: setting.handle, variant: setting.variant.id, stone: stone.id }),
        });
        const answer = await prepared.json().catch(() => ({}));
        if (!prepared.ok) {
          fail(this.t(["setting_gone", "stone_gone", "no_fit"].includes(answer.error) ? `error_${answer.error}` : "error_add"));
          return;
        }
        if (!stone.madeToOrder) {
          const cart = await (await fetch(`${this.root}cart.js`)).json();
          if (cart.items.some((item) => item.variant_id === answer.variant)) {
            fail(this.t("error_in_cart"));
            return;
          }
        }
        const result = await this.addPair(answer.variant);
        if (!result.ok) {
          fail(result.message || this.t("error_add"));
          return;
        }
        leaving = true;
        location.href = `${this.root}${this.config.afterAdd === "checkout" ? "checkout" : "cart"}`;
      } catch (error) {
        console.error("[ring-builder]", error);
        fail(this.t("error_add"));
      } finally {
        this.adding = false;
        if (!leaving) {
          button.removeAttribute("aria-busy");
          button.textContent = this.t("add");
        }
      }
    }

    // A diamond's product can take a moment to reach the storefront the first
    // time, so this tries again. The last try leaves out the nesting, which a
    // few older stores refuse; the checkout rule still keeps the pair together.
    async addPair(stoneVariant) {
      const { setting, stone } = this;
      const id = `${stone.id}-${Date.now().toString(36)}`;
      const name = this.stoneName(stone);
      let message = "";
      for (const pause of [0, 800, 1500, 2500, 0]) {
        await wait(pause);
        const isLast = pause === 0 && message !== "";
        const response = await fetch(`${this.root}cart/add.js`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({
            items: [
              {
                id: setting.variant.id, quantity: 1,
                properties: {
                  ...(setting.size ? { [this.t("ring_size")]: setting.size } : {}),
                  [this.t("diamond")]: [name, ...this.grade(stone)].join(", "),
                  _ring_id: id,
                },
              },
              {
                id: stoneVariant, quantity: 1,
                ...(isLast ? {} : { parent_id: setting.variant.id }),
                properties: { [this.t("set_in")]: setting.title, _ring_id: id },
              },
            ],
          }),
        });
        if (response.ok) return { ok: true };
        const body = await response.json().catch(() => ({}));
        message = (typeof body.description === "string" && body.description) || this.t("error_add");
        if (response.status >= 500 || response.status === 429) break;
      }
      return { ok: false, message };
    }

    /* ---------- events ---------- */

    onClick(event) {
      const button = event.target.closest("[data-action]");
      if (!button || !this.contains(button)) return;
      const { action, value, item, index, key } = button.dataset;
      const attr = (name, text) => `[${name}="${CSS.escape(text)}"]`;
      const actions = {
        start: () => this.go({ rb_start: value, rb_step: null, rb_item: null }),
        step: () => this.go({ rb_step: button.dataset.step, rb_item: null }),
        open: () => {
          this.draft = null;
          this.go({ rb_step: this.step, rb_item: item });
        },
        back: () => this.go({ rb_item: null }),
        retry: () => this.route(true),
        more: () => this.showMore(),
        shape: () => {
          const filter = this.filters[this.step];
          filter.shape = filter.shape === value ? null : value;
          this.refresh(`.rb-shape${attr("data-value", value)}`);
        },
        toggle: () => {
          const values = this.filters.stone[key];
          if (values.includes(value)) values.splice(values.indexOf(value), 1);
          else values.push(value);
          this.refresh(`${attr("data-key", key)}${attr("data-value", value)}`);
        },
        reset: () => {
          this.resetFilters(this.step);
          this.refresh("[data-title]");
        },
        image: () => {
          this.draft.image = value;
          this.redraw(`${attr("data-action", "image")}${attr("data-value", value)}`);
        },
        size: () => {
          this.draft.size = value;
          this.redraw(`${attr("data-action", "size")}${attr("data-value", value)}`);
        },
        option: () => {
          this.pickOption(Number(index), value);
          this.redraw(`${attr("data-index", index)}${attr("data-value", value)}`);
        },
        "choose-setting": () => this.chooseSetting(button),
        "choose-stone": () => this.chooseStone(),
        add: () => this.addToCart(button),
      };
      actions[action]?.();
    }

    redraw(selector) {
      this.renderSettingDetail();
      this.viewElement.querySelector(selector)?.focus({ preventScroll: true });
    }

    pickOption(index, value) {
      const { product } = this.openItem;
      const chosen = this.draft.options;
      chosen[index] = value;
      this.draft.image = null;
      // Keeps the new choice and moves the others to the nearest one in stock.
      const exists = product.variants.some((entry) => entry.available && chosen.every((option, i) => option === null || entry.options[i] === option));
      const nearest = !exists && product.variants.find((entry) => entry.available && entry.options[index] === value);
      // A ring size is never changed silently: it is asked for again instead.
      if (nearest)
        this.draft.options = chosen.map((option, i) => {
          if (option === null || option === nearest.options[i]) return option;
          return isSize(product.options[i].name) ? null : nearest.options[i];
        });
    }

    chooseSetting(button) {
      const { variant, missing } = button.dataset;
      if (!variant) {
        this.querySelector("[data-error]").textContent = missing
          ? this.t("select_first", { name: missing.toLowerCase() })
          : this.t("sold_out");
        return;
      }
      const { setting } = this.openItem;
      const keepsStone = this.stone && this.fits(setting, this.stone);
      this.go({
        rb_step: keepsStone ? "complete" : "stone", rb_item: null, rb_setting: setting.handle, rb_variant: variant,
        rb_size: this.draft.size, rb_stone: keepsStone ? this.stone.id : null,
      });
    }

    chooseStone() {
      const { stone } = this.openItem;
      const keepsSetting = this.setting && this.fits(this.setting, stone);
      this.go({
        rb_step: keepsSetting ? "complete" : "setting", rb_item: null, rb_stone: stone.id,
        ...(keepsSetting ? {} : { rb_setting: null, rb_variant: null, rb_size: null }),
      });
    }

    onChange(event) {
      const { filter } = event.target.dataset;
      if (!filter) return;
      const { value } = event.target;
      const number = value === "" || !(Number(value) >= 0) ? null : Number(value);
      this.filters[this.step][filter] = filter === "sort" ? value : number;
      this.refresh(`[data-filter="${filter}"]`);
    }
  }

  customElements.define("ring-builder", RingBuilder);
})();
