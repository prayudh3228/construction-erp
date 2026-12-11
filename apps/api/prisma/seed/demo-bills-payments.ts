import { financialYearOf, poLineMoney, type Paise } from '@erp/shared';
import { Prisma } from '../../src/generated/prisma/client';
import { type Seed } from './seeds';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const morning = (iso: string) => new Date(`${iso}T05:30:00.000Z`);

/** One fake PO-matched, finance-approved bill and a pending partial payment for the Accounts UI. */
export function demoBillsPaymentsSeed(): Seed {
  return {
    name: '0021-demo-bills-payments',
    description:
      'Fake vendor bill matched to an accepted delivery, plus a partial payment awaiting approval.',
    async run(tx) {
      const project = await tx.project.findUnique({ where: { code: 'PRJ-001' } });
      const po = project
        ? await tx.purchaseOrder.findFirst({
            where: { projectId: project.id, status: 'ISSUED', number: 'PO/2026-27/0001' },
            include: { lines: { orderBy: { position: 'asc' } } },
          })
        : null;
      const receipt = po
        ? await tx.goodsReceipt.findUnique({
            where: { number: 'GRN/PRJ-001/2026-27/0001' },
            include: { lines: { orderBy: { position: 'asc' } } },
          })
        : null;
      const finance = await tx.user.findUnique({
        where: { username: 'demo.finance' },
        include: { role: { select: { name: true } } },
      });
      if (
        !project ||
        !po ||
        !receipt ||
        receipt.status !== 'POSTED' ||
        !finance ||
        !po.lines[0] ||
        !receipt.lines[0]
      )
        return;
      if (
        await tx.vendorBill.findFirst({
          where: { vendorId: po.vendorId!, invoiceKey: 'DEMO-INV-PRJ001-001' },
        })
      )
        return;
      const line = po.lines[0];
      const receiptLine = receipt.lines[0];
      if (
        line.ratePaise === null ||
        line.gstRateBp === null ||
        new Prisma.Decimal(receiptLine.acceptedQty).lessThan('8.000')
      )
        return;
      const date = '2026-12-05';
      const amount = poLineMoney(
        '8.000',
        line.ratePaise as Paise,
        line.discountBp,
        line.gstRateBp,
        po.supplyType === 'inter' ? 'inter' : 'intra',
      );
      const billPolicy = await tx.approvalPolicyVersion.findFirst({
        where: { subject: 'vendor_bill', effectiveFrom: { lte: day(date) } },
        orderBy: { effectiveFrom: 'desc' },
      });
      const paymentPolicy = await tx.approvalPolicyVersion.findFirst({
        where: { subject: 'payment', effectiveFrom: { lte: day(date) } },
        orderBy: { effectiveFrom: 'desc' },
      });
      if (!billPolicy || !paymentPolicy) return;
      await tx.numberSeries.upsert({
        where: { key: 'vendor_bill' },
        create: {
          key: 'vendor_bill',
          pattern: 'BILL/{FY}/{SEQ:5}',
          reset: 'yearly',
          scope: 'company',
          startAt: 1,
        },
        update: {},
      });
      await tx.numberSeries.upsert({
        where: { key: 'payment_voucher' },
        create: {
          key: 'payment_voucher',
          pattern: 'PV/{FY}/{SEQ:5}',
          reset: 'yearly',
          scope: 'company',
          startAt: 1,
        },
        update: {},
      });
      const billNumber = 'BILL/2026-27/00001';
      const bill = await tx.vendorBill.create({
        data: {
          projectId: project.id,
          vendorId: po.vendorId!,
          purchaseOrderId: po.id,
          number: billNumber,
          supplierInvoiceNumber: 'DEMO-INV-PRJ001-001',
          invoiceKey: 'DEMO-INV-PRJ001-001',
          invoiceDate: day(date),
          dueDate: day('2027-01-04'),
          taxablePaise: amount.taxable,
          taxPaise: amount.tax,
          totalPaise: amount.total,
          status: 'DRAFT',
          approvalPolicyId: billPolicy.id,
          routeAmountPaise: amount.total,
          round: 1,
          createdById: finance.id,
          createdByName: finance.displayName,
          submittedAt: morning(date),
          approvedAt: morning('2026-12-06'),
          note: 'Demo bill matched to the first accepted goods receipt.',
          createdAt: morning(date),
          updatedAt: morning('2026-12-06'),
          lines: {
            create: [
              {
                position: 1,
                purchaseOrderLineId: line.id,
                receiptLineId: receiptLine.id,
                description: line.description,
                unit: line.unit,
                quantity: '8.000',
                ratePaise: line.ratePaise,
                taxablePaise: amount.taxable,
                gstRateBp: line.gstRateBp,
                cgstPaise: amount.cgst,
                sgstPaise: amount.sgst,
                igstPaise: amount.igst,
                totalPaise: amount.total,
              },
            ],
          },
        },
      });
      await tx.vendorBill.update({ where: { id: bill.id }, data: { status: 'APPROVED' } });
      await tx.vendorBillApproval.create({
        data: {
          billId: bill.id,
          round: 1,
          step: 1,
          userId: finance.id,
          userName: finance.displayName,
          roleKey: 'finance',
          roleName: finance.role.name,
          note: 'Approved demo invoice match.',
          createdAt: morning('2026-12-06'),
        },
      });
      await tx.issuedNumber.create({
        data: { seriesKey: 'vendor_bill', number: billNumber, issuedAt: morning(date) },
      });
      const period = financialYearOf(date).label;
      await tx.numberCounter.upsert({
        where: {
          seriesKey_period_scopeKey: { seriesKey: 'vendor_bill', period, scopeKey: 'company' },
        },
        create: { seriesKey: 'vendor_bill', period, scopeKey: 'company', lastValue: 1n },
        update: {},
      });

      const paymentNumber = 'PV/2026-27/00001';
      const paymentAmount = amount.total / 2n;
      const payment = await tx.vendorPayment.create({
        data: {
          projectId: project.id,
          vendorId: po.vendorId!,
          number: paymentNumber,
          paymentDate: day('2026-12-07'),
          method: 'bank_transfer',
          methodLabel: 'Bank transfer',
          reference: 'DEMO-UTR-001',
          totalPaise: paymentAmount,
          grossPaise: paymentAmount,
          status: 'DRAFT',
          approvalPolicyId: paymentPolicy.id,
          routeAmountPaise: paymentAmount,
          round: 1,
          createdById: finance.id,
          createdByName: finance.displayName,
          submittedAt: morning('2026-12-07'),
          note: 'Demo part payment for the matched invoice.',
          createdAt: morning('2026-12-07'),
          updatedAt: morning('2026-12-07'),
          allocations: { create: [{ billId: bill.id, amountPaise: paymentAmount }] },
        },
      });
      await tx.vendorPayment.update({ where: { id: payment.id }, data: { status: 'SUBMITTED' } });
      await tx.issuedNumber.create({
        data: {
          seriesKey: 'payment_voucher',
          number: paymentNumber,
          issuedAt: morning('2026-12-07'),
        },
      });
      await tx.numberCounter.upsert({
        where: {
          seriesKey_period_scopeKey: { seriesKey: 'payment_voucher', period, scopeKey: 'company' },
        },
        create: { seriesKey: 'payment_voucher', period, scopeKey: 'company', lastValue: 1n },
        update: {},
      });
    },
  };
}
