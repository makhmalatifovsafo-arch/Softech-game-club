import crypto from 'node:crypto';
import {markBarOrdersPaid} from './barPaymentAllocation.js';
import { postpaidGameBill } from './clientSessionState.js';
import { isMemberSession, isPrepaidMember, prepaidRefund, settleMemberUsage, getMemberSessionSummary } from './memberBilling.js';
import { getFinancialBreakdown } from './financialBreakdown.js';
import {bookingFundingPreview,settleBookingFunding,hasBookingFunding} from './bookingFunds.js';
import { db, getClubSettings } from '../db.js';
import { getSessionBarDebt } from './sessionBarDebt.js';
import { isPostpaidSession } from './sessionMode.js';
import { ClientManager } from './clientManager.js';
import { logAuditEvent } from './auditService.js';

/**
 * Bar Order Ledger & Session Financial Reconciliation Engine
 * Softech Game Club Management System
 */
export class BarLedgerService {

  /**
   * Seans yakunlanishidan oldin to'liq hisob-kitobni (O'yin vaqti + Bar buyurtmalari)
   * oldindan hisoblab chiqarish va ko'rsatish
   */
  static getSessionCheckoutPreview(target, clubId = 1) {
    if (!target) {
      throw new Error('Seans ID yoki Kompyuter ID talab qilinadi.');
    }

    const targetNum = /^\d+$/.test(String(target).trim()) ? parseInt(target, 10) : -999999;
    const pc = db.prepare(`
      SELECT id, name, pc_number, current_session_id, club_id 
      FROM computers 
      WHERE club_id = ? AND (id = ? OR name = ? OR pc_number = ?)
    `).get(clubId, String(target), String(target), targetNum);

    const sessionId = pc?.current_session_id || target;

    const session = db.prepare(`
      SELECT s.*, c.name as computer_name, c.pc_number, c.id as resolved_pc_id, t.price_per_hour, t.name as tariff_name
      FROM sessions s
      LEFT JOIN computers c ON s.computer_id = c.id AND s.club_id = c.club_id
      LEFT JOIN tariffs t ON s.tariff_id = t.id
      WHERE s.id = ? AND s.club_id = ? AND s.status IN ('ACTIVE','COMPLETED')
    `).get(sessionId, clubId);

    if (!session) {
      throw new Error('Faol seans topilmadi.');
    }

    const targetClubId = session.club_id || pc?.club_id || clubId || 1;
    const startedAt = new Date(session.started_at).getTime();
    const now = session.status === 'COMPLETED' ? Date.parse(session.ends_at) : Date.now();
    const playedMinutes = Math.max(1, Math.ceil((now - startedAt) / 60000));
    const playedHours = Number((playedMinutes / 60).toFixed(1));
    const isPostpaid = !isMemberSession(session) && isPostpaidSession(session);
    const vipSettings = isPostpaid ? getClubSettings(targetClubId) : null;
    const member = isMemberSession(session) ? db.prepare('SELECT id,username,balance FROM users WHERE id=? AND club_id=?').get(session.user_id,session.club_id) : null;
    const cashPrepaid = !isMemberSession(session) && !isPostpaid && session.status === 'ACTIVE';
    const refund = (isPrepaidMember(session) || cashPrepaid) && session.status === 'ACTIVE' ? prepaidRefund(session,new Date(now)) : null;

    // 1. O'yin vaqti narxi hisob-kitobi
    let gameBill = 0;
    if (session.status === 'COMPLETED') gameBill = Number(session.total_amount ?? session.paid_amount ?? 0);
    else if (isPostpaid) gameBill = postpaidGameBill(session,now);
    else gameBill = Number(session.paid_amount || session.total_amount || 0);
    if (refund) gameBill = refund.usedAmount;

    // 2. Ushbu seansga/stolda biriktirilgan tasdiqlangan va to'lanmagan bar buyurtmalari
    const computerRef = session.resolved_pc_id || pc?.id || session.computer_id;
    const computerNum = session.pc_number || pc?.pc_number || targetNum;

    const pendingOrders = getSessionBarDebt(db, session, computerNum).orders;
    const fundingPending=hasBookingFunding(db,session.id)&&!db.prepare('SELECT 1 FROM session_funding_settlements WHERE session_id=?').get(session.id);
    if (session.status === 'COMPLETED' && pendingOrders.length === 0 && !fundingPending)
      throw new Error('Seans hisobi allaqachon yopilgan.');

    let barBill = 0;
    const barItems = [];
    const itemSummaryMap = new Map();

    for (const order of pendingOrders) {
      barBill += Number(order.total_amount || 0);
      const items = db.prepare('SELECT * FROM bar_order_items WHERE order_id = ?').all(order.id);
      for (const it of items) {
        barItems.push({
          orderId: order.id,
          orderNumber: order.order_number,
          barItemId: it.bar_item_id,
          itemName: it.item_name,
          quantity: it.quantity,
          unitPrice: it.unit_price,
          totalPrice: it.total_price
        });

        const currentQty = itemSummaryMap.get(it.item_name) || 0;
        itemSummaryMap.set(it.item_name, currentQty + it.quantity);
      }
    }

    // Bar buyurtmalari qisqacha matni (masalan: "2x Cola, 1x Chips")
    const barSummaryParts = [];
    for (const [name, qty] of itemSummaryMap.entries()) {
      barSummaryParts.push(`${qty}x ${name}`);
    }
    const barSummaryText = barSummaryParts.length > 0 ? barSummaryParts.join(', ') : 'Buyurtmalar yo\'q';

    // 3. Umumiy hisob-kitob (Reconciliation)
    // Postpaid bo'lsa: GameBill + BarBill. 
    // Prepaid bo'lsa: Game allaqachon to'langan, mijoz faqat BarBill to'laydi (yoki jami kassa formulasi bilan ko'rsatiladi).
    const totalSessionCost = gameBill + barBill;
    const funding=bookingFundingPreview(db,session,gameBill,barBill);
    const gameAmountToCollect = funding?.gameAmountToCollect ?? (!isPostpaid ? 0 : session.status === 'ACTIVE' ? gameBill : Math.max(0,gameBill-Number(session.paid_amount || 0)));
    const prepaidCredit = funding?.prepaidCredit ?? (cashPrepaid ? refund.amount : 0);
    const amountToCollect = funding?.amountToCollect ?? Math.max(0, gameAmountToCollect + barBill - prepaidCredit);
    const refundAmount = funding?.refundAmount ?? Math.max(0, prepaidCredit - barBill);

    // Formula matni
    const durationLabel = playedHours >= 1 ? `${playedHours} soat` : `${playedMinutes} daqiqa`;
    const formulaText = barBill > 0
      ? `O'yin vaqti: ${durationLabel} (${gameBill.toLocaleString()} UZS) + Bardan: ${barSummaryText} (${barBill.toLocaleString()} UZS) = JAMI: ${totalSessionCost.toLocaleString()} UZS`
      : `O'yin vaqti: ${durationLabel} (${gameBill.toLocaleString()} UZS) = JAMI: ${totalSessionCost.toLocaleString()} UZS`;

    return {
      success: true,
      sessionId: session.id,
      sessionStatus: session.status,
      pendingOrderIds: pendingOrders.map(order => order.id),
      computerId: session.computer_id,
      computerName: session.computer_name || `PC-${session.pc_number || session.computer_id}`,
      customerName: session.customer_name || 'Mehmon',
      startedAt: session.started_at,
      playedMinutes,
      playedHours,
      isPostpaid,
      pricingMode: vipSettings?.vip_pricing_mode || null,
      customPrice: vipSettings?.vip_pricing_mode === 'CUSTOM' ? vipSettings.vip_custom_price : null,
      isMember: Boolean(member),
      member: member ? { accountId:member.id, username:member.username, balance:Number(member.balance), refundAmount:refund?.amount || 0 } : null,
      tariffName: session.tariff_name || (isPostpaid ? 'VIP Postpaid' : 'Standart'),
      gameBill,
      gameAmountToCollect,
      barBill,
      finalBill: totalSessionCost,
      amountToCollect,
      prepaidCredit,
      refundAmount,
      balanceRefund:funding?.balanceRefund||0,
      depositApplied:funding?.depositApplied||0,
      paidBefore:funding?.paidBefore??Number(session.paid_amount||0),
      barItems,
      barSummaryText,
      formulaText,
      pendingOrderCount: pendingOrders.length
    };
  }

  /**
   * Seansni to'liq yopish va to'lovlarni transactions jadvaliga ajratib yozish
   */
  static executeSessionCheckout({ target, paymentMethod = 'CASH', cashierUserId, clubId = 1, broadcastUpdate = null, transaction = null }) {
    let preview = this.getSessionCheckoutPreview(target, clubId);
    const validPayMethod = ['CARD', 'CLICK', 'PAYME'].includes(paymentMethod) ? 'CARD' : 'CASH';

    if(!transaction)db.exec('BEGIN TRANSACTION;');
    try {
      const settlement = preview.sessionStatus === 'ACTIVE' ? settleMemberUsage(preview.sessionId,new Date(),true,true) : null;
      preview = this.getSessionCheckoutPreview(target, clubId);
      const targetClubId = clubId || 1;
      const fundingSettled=settleBookingFunding(db,db.prepare('SELECT * FROM sessions WHERE id=? AND club_id=?').get(preview.sessionId,targetClubId),preview,validPayMethod,cashierUserId);
      if(!fundingSettled){
      const original = preview.prepaidCredit > 0
        ? db.prepare("SELECT payment_method,payment_type FROM transactions WHERE session_id=? AND club_id=? AND amount>0 AND transaction_type!='BAR_SALE' ORDER BY created_at LIMIT 1").get(preview.sessionId,targetClubId)
        : null;
      const prepaidMethod = original?.payment_type || original?.payment_method || validPayMethod;
      // Reverse unused prepaid game receipts, then record the full bar sale.
      // Their net is the actual cash collected/refunded; reports retain game usage only.
      if (preview.prepaidCredit > 0) {
        db.prepare(`INSERT INTO transactions (id,club_id,session_id,amount,payment_type,payment_method,transaction_type,created_by,notes)
          VALUES (?,?,?,?,?,?,'REFUND',?,'REFUND (Zdacha)')`).run(
          'tx_refund_'+crypto.randomUUID(),targetClubId,preview.sessionId,-preview.prepaidCredit,prepaidMethod,prepaidMethod,String(cashierUserId || 'system'));
      }

      // 1. O'yin vaqti tranzaksiyasi (agar Postpaid bo'lsa va to'lov olinayotgan bo'lsa)
      if (preview.gameAmountToCollect > 0) {
        db.prepare(`
          INSERT INTO transactions (id, club_id, session_id, amount, payment_type, payment_method, transaction_type, created_by, notes)
          VALUES (?, ?, ?, ?, ?, ?, 'POSTPAID_SETTLEMENT', ?, ?)
        `).run(
          `tx_game_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 6)}`,
          targetClubId,
          preview.sessionId,
          preview.gameAmountToCollect,
          validPayMethod,
          validPayMethod,
          String(cashierUserId || 'system'),
          `GAME_TIME_SETTLEMENT: ${preview.playedHours}h`
        );
      }

      // 2. Bar savdosi tranzaksiyasi (agar barda to'lanmagan buyurtmalar bo'lsa)
      if (preview.barBill > 0) {
        const prepaidBarAmount = Math.min(preview.barBill, preview.prepaidCredit);
        const externalBarAmount = preview.barBill - prepaidBarAmount;
        const insertBarSale = db.prepare(`
          INSERT INTO transactions (id, club_id, session_id, amount, payment_type, payment_method, transaction_type, created_by, notes)
          VALUES (?, ?, ?, ?, ?, ?, 'BAR_SALE', ?, ?)
        `);
        const recordBarPart = (amount, method, source) => {
          if (amount <= 0) return;
          insertBarSale.run(
            `tx_bar_${crypto.randomUUID()}`, targetClubId, preview.sessionId, amount,
            method, method, String(cashierUserId || 'system'),
            `BAR_SALE_CHECKOUT_${source}: ${preview.barSummaryText}`);
        };
        recordBarPart(prepaidBarAmount, prepaidMethod, 'PREPAID_CREDIT');
        recordBarPart(externalBarAmount, validPayMethod, 'COLLECTED');

        // Barcha tegishli bar buyurtmalarini PAID holatiga o'tkazish
        markBarOrdersPaid(db,targetClubId,preview.pendingOrderIds,[
          {method:prepaidMethod,amount:prepaidBarAmount},{method:validPayMethod,amount:externalBarAmount}]);
      }

      }
      // 3. Sessiyani yakunlash (COMPLETED)
      db.prepare(`
        UPDATE sessions 
        SET status = 'COMPLETED', ends_at = CASE WHEN status='ACTIVE' THEN strftime('%Y-%m-%dT%H:%M:%fZ','now') ELSE ends_at END,
          total_amount = ?, paid_amount = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND status = 'ACTIVE'
      `).run(preview.gameBill, preview.gameBill, preview.sessionId);
      if(preview.sessionStatus==='COMPLETED'&&(preview.gameAmountToCollect>0||fundingSettled))
        db.prepare("UPDATE sessions SET paid_amount=? WHERE id=? AND club_id=? AND status='COMPLETED'").run(preview.gameBill,preview.sessionId,targetClubId);

      // 4. Kompyuterni qulflash
      const locked = db.prepare(`
        UPDATE computers 
        SET status = 'LOCKED', current_session_id = NULL, updated_at = CURRENT_TIMESTAMP 
        WHERE id = ? AND club_id = ? AND current_session_id = ?
      `).run(preview.computerId, targetClubId, preview.sessionId);

      const memberSummary = getMemberSessionSummary(preview.sessionId);
      if(!transaction)db.exec('COMMIT;');

      // 5. Kiosk agentiga seans tugaganligi va ekranni qulflash haqida signal yuborish
      const deliver=()=>{
      if (locked.changes > 0) {
      ClientManager.send(preview.computerId, 'STOP_SESSION', {
        sessionId: preview.sessionId,
        reason: 'CHECKOUT_COMPLETED',
        memberSummary,
        amountToCollect: preview.amountToCollect,
        refundAmount: preview.refundAmount,
        balanceRefund:preview.balanceRefund,
        checkoutMessage: preview.barBill > 0
          ? `Siz ${preview.barSummaryText} olgansiz.\n${preview.refundAmount > 0
            ? `Kassadan ${preview.refundAmount.toLocaleString('uz-UZ')} so‘m qaytim olishni unutmang 😊`
            : preview.amountToCollect > 0
              ? `Kassaga ${preview.amountToCollect.toLocaleString('uz-UZ')} so‘m to‘lashni unutmang 😊`
              : 'Hisob-kitob teng: qo‘shimcha to‘lov yo‘q 😊'}`
          : null,
        forceKillApps: true,
        message: 'Seans muvaffaqiyatli yakunlandi. Tashrifingiz uchun rahmat!'
      });

      ClientManager.send(preview.computerId, 'LOCK_SCREEN', {
        reason: 'SESSION_COMPLETED',
        message: 'Seans yakunlandi. Yangi seans boshlash uchun kassaga murojaat qiling.'
      });
      }

      // 6. Audit jurnaliga hodisani yozish
      logAuditEvent(targetClubId, null, 'SESSION_STOP', {
        sessionId: preview.sessionId,
        computerId: preview.computerId,
        gameBill: preview.gameBill,
        barBill: preview.barBill,
        finalBill: preview.finalBill,
        paidBefore: preview.paidBefore,
        depositApplied: preview.depositApplied,
        barSummary: preview.barSummaryText,
        formula: preview.formulaText,
        paymentMethod: validPayMethod
      });

      if (typeof broadcastUpdate === 'function') {
        try { broadcastUpdate(); }
        catch (error) { console.warn('[Checkout notification]', error.message); }
      }
      };
      if(transaction)transaction.afterCommit.push(deliver);else deliver();

      return {
        success: true,
        sessionId: preview.sessionId,
        computerId: preview.computerId,
        playedMinutes: preview.playedMinutes,
        gameBill: preview.gameBill,
        barBill: preview.barBill,
        finalBill: preview.finalBill,
        amountCollected: preview.amountToCollect,
        paidBefore: preview.paidBefore,
        depositApplied: preview.depositApplied,
        refundAmount: settlement?.refundAmount || preview.refundAmount || 0,
        balanceRefund:preview.balanceRefund||0,
        memberSummary,
        formulaText: preview.formulaText,
        barSummaryText: preview.barSummaryText,
        paymentMethod: validPayMethod
      };
    } catch (err) {
      if(!transaction)try { db.exec('ROLLBACK;'); } catch {}
      throw err;
    }
  }

  /**
   * Kassa va Daily Reports uchun moliyaviy hisobot va bar savdosi tafsilotlari
   */
  static getDailyFinancialReport({ fromDate, toDate, clubId = null }) {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

    const fromParam = fromDate || todayStr;
    const toParam = toDate || todayStr;

    const breakdown = getFinancialBreakdown(db, fromParam, toParam, clubId);
    const gameCash = breakdown.receipts.GAME.CASH;
    const gameCard = breakdown.receipts.GAME.CARD;
    const gameBalance = breakdown.gameBalance;
    const gameRevenue = gameCash + gameCard + gameBalance;

    // 2. Bar savdosi:
    // a) Bardan (klientlar o'tirgan stollaridan / PC sessiyalaridan) tushgan pul
    const barInSessionRow = clubId === null
      ? db.prepare(`
          SELECT COALESCE(SUM(total_amount), 0) as total FROM bar_orders
          WHERE date(COALESCE(paid_at,created_at), 'localtime') >= ? AND date(COALESCE(paid_at,created_at), 'localtime') <= ?
            AND payment_status = 'PAID'
            AND (payment_method = 'ON_PC_SESSION' OR session_id IS NOT NULL OR computer_id IS NOT NULL)
        `).get(fromParam, toParam)
      : db.prepare(`
          SELECT COALESCE(SUM(total_amount), 0) as total FROM bar_orders
          WHERE club_id = ?
            AND date(COALESCE(paid_at,created_at), 'localtime') >= ? AND date(COALESCE(paid_at,created_at), 'localtime') <= ?
            AND payment_status = 'PAID'
            AND (payment_method = 'ON_PC_SESSION' OR session_id IS NOT NULL OR computer_id IS NOT NULL)
        `).get(clubId, fromParam, toParam);

    // b) Bardan (to'g'ridan-to'g'ri naqdga / kassadan stolsiz) tushgan pul
    const barDirectRow = clubId === null
      ? db.prepare(`
          SELECT COALESCE(SUM(total_amount), 0) as total FROM bar_orders
          WHERE date(COALESCE(paid_at,created_at), 'localtime') >= ? AND date(COALESCE(paid_at,created_at), 'localtime') <= ?
            AND payment_status = 'PAID'
            AND (computer_id IS NULL AND (session_id IS NULL OR session_id = ''))
        `).get(fromParam, toParam)
      : db.prepare(`
          SELECT COALESCE(SUM(total_amount), 0) as total FROM bar_orders
          WHERE club_id = ?
            AND date(COALESCE(paid_at,created_at), 'localtime') >= ? AND date(COALESCE(paid_at,created_at), 'localtime') <= ?
            AND payment_status = 'PAID'
            AND (computer_id IS NULL AND (session_id IS NULL OR session_id = ''))
        `).get(clubId, fromParam, toParam);

    const barInSessionRevenue = Number(barInSessionRow?.total || 0);
    const barDirectRevenue = Number(barDirectRow?.total || 0);
    const barRevenue = barInSessionRevenue + barDirectRevenue;

    // 3. Bar Sof Foydasi
    const barProfitRows = clubId === null
      ? db.prepare(`
          SELECT boi.total_price, boi.quantity, COALESCE(boi.buy_price, bi.buy_price, 0) as buy_price
          FROM bar_order_items boi
          JOIN bar_orders bo ON bo.id = boi.order_id
          LEFT JOIN bar_items bi ON bi.id = boi.bar_item_id
          WHERE date(COALESCE(bo.paid_at,bo.created_at), 'localtime') >= ? AND date(COALESCE(bo.paid_at,bo.created_at), 'localtime') <= ?
            AND bo.payment_status = 'PAID'
        `).all(fromParam, toParam)
      : db.prepare(`
          SELECT boi.total_price, boi.quantity, COALESCE(boi.buy_price, bi.buy_price, 0) as buy_price
          FROM bar_order_items boi
          JOIN bar_orders bo ON bo.id = boi.order_id
          LEFT JOIN bar_items bi ON bi.id = boi.bar_item_id
          WHERE bo.club_id = ?
            AND date(COALESCE(bo.paid_at,bo.created_at), 'localtime') >= ? AND date(COALESCE(bo.paid_at,bo.created_at), 'localtime') <= ?
            AND bo.payment_status = 'PAID'
        `).all(clubId, fromParam, toParam);

    let barProfit = 0;
    for (const row of barProfitRows) {
      barProfit += (Number(row.total_price || 0) - (Number(row.buy_price || 0) * Number(row.quantity || 1)));
    }

    // 4. Qaysi tovarlar eng ko'p sotilgani statistikasi (Top-Selling Bar Items)
    const topSellingRows = clubId === null
      ? db.prepare(`
          SELECT 
            boi.item_name,
            COALESCE(bi.category, 'DRINKS') as category,
            SUM(boi.quantity) as total_quantity,
            SUM(boi.total_price) as total_sales,
            COALESCE(boi.buy_price, bi.buy_price, 0) as buy_price,
            SUM(boi.total_price - COALESCE(boi.buy_price, bi.buy_price, 0) * boi.quantity) as net_profit
          FROM bar_order_items boi
          JOIN bar_orders bo ON bo.id = boi.order_id
          LEFT JOIN bar_items bi ON bi.id = boi.bar_item_id
          WHERE date(COALESCE(bo.paid_at,bo.created_at), 'localtime') >= ? AND date(COALESCE(bo.paid_at,bo.created_at), 'localtime') <= ?
            AND bo.payment_status = 'PAID'
          GROUP BY boi.bar_item_id, boi.item_name
          ORDER BY total_quantity DESC, total_sales DESC
          LIMIT 10
        `).all(fromParam, toParam)
      : db.prepare(`
          SELECT 
            boi.item_name,
            COALESCE(bi.category, 'DRINKS') as category,
            SUM(boi.quantity) as total_quantity,
            SUM(boi.total_price) as total_sales,
            COALESCE(boi.buy_price, bi.buy_price, 0) as buy_price,
            SUM(boi.total_price - COALESCE(boi.buy_price, bi.buy_price, 0) * boi.quantity) as net_profit
          FROM bar_order_items boi
          JOIN bar_orders bo ON bo.id = boi.order_id
          LEFT JOIN bar_items bi ON bi.id = boi.bar_item_id
          WHERE bo.club_id = ?
            AND date(COALESCE(bo.paid_at,bo.created_at), 'localtime') >= ? AND date(COALESCE(bo.paid_at,bo.created_at), 'localtime') <= ?
            AND bo.payment_status = 'PAID'
          GROUP BY boi.bar_item_id, boi.item_name
          ORDER BY total_quantity DESC, total_sales DESC
          LIMIT 10
        `).all(clubId, fromParam, toParam);

    const topSellingItems = topSellingRows.map((row, idx) => ({
      rank: idx + 1,
      itemName: row.item_name,
      category: row.category,
      totalQuantity: Number(row.total_quantity || 0),
      totalSales: Number(row.total_sales || 0),
      netProfit: Number(row.net_profit || 0)
    }));

    const topupRevenue = breakdown.topupReceipts;
    const totalNetRevenue = breakdown.total;
    const salesRevenue = gameRevenue + barRevenue;

    return {
      from: fromParam,
      to: toParam,
      summary: {
        totalRevenue: totalNetRevenue,
        gameRevenue,
        gameBalance,
        salesRevenue,
        cashReceipts: totalNetRevenue,
        gameCash,
        gameCard,
        barRevenue,
        barInSessionRevenue,
        barDirectRevenue,
        barProfit,
        topupRevenue
      },
      topSellingItems,
      breakdown
    };
  }
}
