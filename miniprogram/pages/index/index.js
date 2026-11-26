const STORE_KEY = 'lycheepay.v1';

// 减免规则（金额单位：分）
const RULES = {
  mai: { amount: 2000 },
  deng: { amount: 100 },
  full: { step: 10000, amount: 500 },
};

const defaultState = () => ({
  products: [], // { n: 序号, p: 价格(分), s?: 库存 }
  selected: {}, // 序号 -> 数量
  sold: {}, // 序号 -> 已完成订单的数量
  rules: { mai: false, deng: false, full: false },
});

function load() {
  try {
    const s = wx.getStorageSync(STORE_KEY);
    if (s && Array.isArray(s.products)) {
      return { ...defaultState(), ...s, rules: { ...defaultState().rules, ...s.rules } };
    }
  } catch (_) { /* ignore */ }
  return defaultState();
}

const fmt = (cents) => {
  const v = cents / 100;
  return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/0$/, '');
};

const toCents = (str) => (String(str).trim() === '' ? NaN : Math.round(Number(str)) * 100);

const toast = (title) => wx.showToast({ title, icon: 'none', duration: 1600 });

Page({
  data: {
    tab: 'checkout',
    total: '0',
    chips: [],
    detail: '未选择商品',
    items: [],
    rules: { mai: false, deng: false, full: false },
    list: [],
    countText: '',
    inFrom: '',
    inTo: '',
    inPrice: '',
    inStock: '',
    focusPrice: false,
  },

  onLoad() {
    this.state = load();
    this.sorted = [];
    this.switchTab(this.state.products.length ? 'checkout' : 'setup');
  },

  save() {
    wx.setStorageSync(STORE_KEY, this.state);
  },

  // 库存余量：负数表示超卖，无库存限制返回 null
  remain(x, q) {
    return x.s == null ? null : x.s - (this.state.sold[x.n] || 0) - q;
  },

  // ---------- 计算 ----------
  calc() {
    const { state } = this;
    const map = new Map(state.products.map((x) => [x.n, x]));
    const lines = Object.entries(state.selected)
      .map(([n, q]) => ({ n: Number(n), q, x: map.get(Number(n)) }))
      .filter((l) => l.x && l.q > 0)
      .map((l) => ({ n: l.n, q: l.q, p: l.x.p, rem: this.remain(l.x, l.q) }))
      .sort((a, b) => a.n - b.n);
    const count = lines.reduce((s, l) => s + l.q, 0);
    const subtotal = lines.reduce((s, l) => s + l.p * l.q, 0);

    const off = { full: 0, mai: 0, deng: 0 };
    if (count) {
      if (state.rules.full) off.full = Math.floor(subtotal / RULES.full.step) * RULES.full.amount;
      if (state.rules.mai) off.mai = RULES.mai.amount;
      if (state.rules.deng) off.deng = RULES.deng.amount;
    }
    const discount = off.full + off.mai + off.deng;
    const total = Math.max(0, subtotal - discount);
    return { lines, count, subtotal, off, discount, total };
  },

  // ---------- 结账页 ----------
  itemView(x) {
    const q = this.state.selected[x.n] || 0;
    const rem = this.remain(x, q);
    const over = rem !== null && rem < 0;
    let stockTxt = '';
    if (rem !== null) stockTxt = over ? ` 超${-rem}` : ` 剩${rem}`;
    return { n: x.n, pText: fmt(x.p), q, over, stockTxt };
  },

  totalView() {
    const r = this.calc();
    const chips = r.lines.map((l) => ({
      n: l.n,
      pText: fmt(l.p),
      times: l.q > 1 ? ' ×' + l.q : '',
      warn: l.rem !== null && l.rem < 0,
    }));
    let detail = '未选择商品';
    if (r.count) {
      const parts = [`共${r.count}件 ¥${fmt(r.subtotal)}`];
      if (r.off.full) parts.push(`满减 -${fmt(r.off.full)}`);
      if (r.off.mai) parts.push(`麦序 -${fmt(r.off.mai)}`);
      if (r.off.deng) parts.push(`灯牌 -${fmt(r.off.deng)}`);
      detail = parts.join('  ·  ');
    }
    return { total: fmt(r.total), chips, detail };
  },

  renderCheckout() {
    this.sorted = [...this.state.products].sort((a, b) => a.n - b.n);
    this.setData({
      items: this.sorted.map((x) => this.itemView(x)),
      rules: { ...this.state.rules },
      ...this.totalView(),
    });
  },

  changeQty(i, delta) {
    const x = this.sorted[i];
    if (!x) return;
    const { state } = this;
    const next = (state.selected[x.n] || 0) + delta;
    if (next > 0) state.selected[x.n] = next;
    else delete state.selected[x.n];
    state.rules.full = this.calc().subtotal >= RULES.full.step;
    this.save();
    this.setData({
      [`items[${i}]`]: this.itemView(x),
      rules: { ...state.rules },
      ...this.totalView(),
    });
    wx.vibrateShort({ type: 'light', fail() {} });
  },

  onItemTap(e) {
    this.changeQty(e.currentTarget.dataset.i, 1);
  },

  onMinus(e) {
    this.changeQty(e.currentTarget.dataset.i, -1);
  },

  onRule(e) {
    const k = e.currentTarget.dataset.rule;
    this.state.rules[k] = !this.state.rules[k];
    this.save();
    this.setData({ [`rules.${k}`]: this.state.rules[k], ...this.totalView() });
  },

  resetOrder() {
    this.state.selected = {};
    this.state.rules = { mai: false, deng: false, full: false };
    this.save();
    this.renderCheckout();
  },

  onClear() {
    this.resetOrder();
  },

  onDone() {
    const entries = Object.entries(this.state.selected);
    if (!entries.length) return;
    for (const [n, q] of entries) this.state.sold[n] = (this.state.sold[n] || 0) + q;
    this.resetOrder();
    toast('已记录，下一单');
  },

  // ---------- 设置页 ----------
  renderSetup() {
    const { state } = this;
    this.sorted = [...state.products].sort((a, b) => a.n - b.n);
    this.setData({
      countText: this.sorted.length ? `共 ${this.sorted.length} 件` : '',
      list: this.sorted.map((x) => ({
        n: x.n,
        sold: state.sold[x.n] || 0,
        pText: fmt(x.p),
        sText: x.s == null ? '' : String(x.s),
      })),
    });
  },

  onField(e) {
    this.setData({ [e.currentTarget.dataset.key]: e.detail.value });
  },

  onPriceBlur() {
    if (this.data.focusPrice) this.setData({ focusPrice: false });
  },

  onAdd() {
    const { inFrom, inTo, inPrice, inStock } = this.data;
    const from = parseInt(inFrom, 10);
    const to = String(inTo).trim() === '' ? from : parseInt(inTo, 10);
    const price = toCents(inPrice);
    const stock = String(inStock).trim() === '' ? null : parseInt(inStock, 10);

    if (!(from > 0) || !(to >= from)) return toast('请检查序号');
    if (!(price >= 0)) return toast('请输入价格');
    if (stock !== null && !(stock >= 0)) return toast('请检查库存');
    if (to - from > 999) return toast('一次最多添加 1000 个');

    const map = new Map(this.state.products.map((x) => [x.n, x]));
    for (let n = from; n <= to; n++) {
      const item = map.get(n) || { n };
      item.p = price;
      if (stock !== null) item.s = stock;
      if (!map.has(n)) this.state.products.push(item);
    }
    this.save();
    this.renderSetup();
    toast(`已添加 ${from === to ? from + ' 号' : from + '–' + to + ' 号'}  ¥${fmt(price)}`);

    // 方便连续录入：下一个序号自动接上
    this.setData({ inFrom: String(to + 1), inTo: '', focusPrice: true });
  },

  // 输入非法时先写入输入值再还原，确保原生输入框同步
  restoreInput(path, typed, original) {
    this.setData({ [path]: typed }, () => this.setData({ [path]: original }));
  },

  onPriceEdit(e) {
    const i = e.currentTarget.dataset.i;
    const row = this.data.list[i];
    const item = row && this.state.products.find((x) => x.n === row.n);
    if (!item) return;
    const typed = e.detail.value;
    const price = toCents(typed);
    if (!(price >= 0)) {
      this.restoreInput(`list[${i}].pText`, typed, fmt(item.p));
      return;
    }
    item.p = price;
    this.save();
    this.setData({ [`list[${i}].pText`]: fmt(price) });
  },

  onStockEdit(e) {
    const i = e.currentTarget.dataset.i;
    const row = this.data.list[i];
    const item = row && this.state.products.find((x) => x.n === row.n);
    if (!item) return;
    const typed = e.detail.value;
    const v = String(typed).trim() === '' ? null : parseInt(typed, 10);
    if (v !== null && !(v >= 0)) {
      this.restoreInput(`list[${i}].sText`, typed, item.s == null ? '' : String(item.s));
      return;
    }
    if (v === null) delete item.s;
    else item.s = v;
    this.save();
    this.setData({ [`list[${i}].sText`]: v === null ? '' : String(v) });
  },

  onDelete(e) {
    const n = e.currentTarget.dataset.n;
    const { state } = this;
    state.products = state.products.filter((x) => x.n !== n);
    delete state.selected[n];
    delete state.sold[n];
    this.save();
    this.renderSetup();
  },

  onResetSold() {
    wx.showModal({
      title: '已售清零',
      content: '确定清零所有商品的已售数量吗？',
      confirmColor: '#e5484d',
      success: (res) => {
        if (!res.confirm) return;
        this.state.sold = {};
        this.save();
        this.renderSetup();
        toast('已售已清零');
      },
    });
  },

  onResetAll() {
    wx.showModal({
      title: '新场次',
      content: '将清空所有商品、已售和当前订单，确定吗？',
      confirmColor: '#e5484d',
      success: (res) => {
        if (!res.confirm) return;
        this.state = defaultState();
        this.save();
        this.setData({ inFrom: '', inTo: '', inPrice: '', inStock: '' });
        this.renderSetup();
        toast('已清空，可以设置新场次');
      },
    });
  },

  // ---------- 标签切换 ----------
  onTab(e) {
    this.switchTab(e.currentTarget.dataset.tab);
  },

  switchTab(name) {
    this.setData({ tab: name }, () => {
      if (name === 'checkout') this.renderCheckout();
      else this.renderSetup();
    });
  },
});
