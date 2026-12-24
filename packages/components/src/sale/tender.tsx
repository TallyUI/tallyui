import { useReducer, type JSX } from 'react';
import { type PaymentMethodDescriptor } from '@tallyui/core';
import { initTenderState, tenderReducer, type useSale } from '@tallyui/pos';
import { openingMethodId, type useTender } from './use-tender';
import { TenderPane, type TenderPaneProps } from './tender-pane';

type Sale = ReturnType<typeof useSale>;

function HostedPane({ sale, method, methods, ledger, back, backRequest, confirmVoid, beforeVoid, afterVoid, approveRelease, partialDriver, beforeTake, onTaken, completeOnPaid, offline, settlesLater, legNote, percentSplit, drivers, onOpenReaderSettings, pickList, physicalKeys, pinnedAction, tender }: TenderProps & { method: string }) {
  const [state, dispatch] = useReducer(tenderReducer, { methodId: openingMethodId(method, methods), balanceMinor: sale.order.balanceDueMinor, payments: sale.order.payments }, initTenderState);
  return <TenderPane sale={sale} state={tender ? tender.state : state} dispatch={tender ? tender.dispatch : dispatch} methods={methods} ledger={ledger} back={back} backRequest={backRequest} confirmVoid={confirmVoid} beforeVoid={beforeVoid} afterVoid={afterVoid} approveRelease={approveRelease} partialDriver={partialDriver} beforeTake={beforeTake} onTaken={onTaken} completeOnPaid={completeOnPaid} offline={offline} settlesLater={settlesLater} legNote={legNote} percentSplit={percentSplit} drivers={drivers} onOpenReaderSettings={onOpenReaderSettings} pickList={pickList} physicalKeys={physicalKeys} pinnedAction={pinnedAction} />;
}

type TenderProps = { sale: Sale; methods?: PaymentMethodDescriptor[]; /** Passed to TenderPane: `false` leaves the ledger to Cart's `tenderLedger`. Default `true`. */ ledger?: boolean; /** Passed to TenderPane: `false` hides Back (v2's phone checkout). Default `true`. */ back?: boolean;
  /** Passed to TenderPane. */ backRequest?: TenderPaneProps['backRequest'];
  /** Passed to TenderPane's ledger: v2's "Cancel this payment?" before a leg is voided. Default `false`. */ confirmVoid?: boolean;
  /** Passed to TenderPane's ledger and its cancel-payment view: runs before either voids a leg; the void waits for it. */ beforeVoid?: TenderPaneProps['beforeVoid'];
  /** Passed to TenderPane's ledger and its cancel-payment view: runs after either voids a leg `beforeVoid` approved, with whether it was voided. */ afterVoid?: TenderPaneProps['afterVoid'];
  approveRelease?: TenderPaneProps['approveRelease'];
  beforeTake?: TenderPaneProps['beforeTake'];
  partialDriver?: TenderPaneProps['partialDriver'];
  onTaken?: TenderPaneProps['onTaken'];
  /** Passed to TenderPane. */ completeOnPaid?: TenderPaneProps['completeOnPaid'];
  offline?: TenderPaneProps['offline'];
  /** Passed to TenderPane. */ settlesLater?: TenderPaneProps['settlesLater'];
  /** Passed to TenderPane. */ legNote?: TenderPaneProps['legNote'];
  percentSplit?: TenderPaneProps['percentSplit'];
  /** Passed to TenderPane: offers each device method whose provider has a driver here. */ drivers?: TenderPaneProps['drivers'];
  /** Passed to TenderPane: opens the host's card-reader settings from the reader line. */ onOpenReaderSettings?: TenderPaneProps['onOpenReaderSettings'];
  /** Passed to TenderPane: v2's phone Pick items list. */ pickList?: TenderPaneProps['pickList'];
  /** Passed to TenderPane. */ physicalKeys?: TenderPaneProps['physicalKeys'];
  /** Give the pane a bounded height without a wrapping ScrollView. */ pinnedAction?: TenderPaneProps['pinnedAction'];
  /** One reducer shared with Cart's `picker` (useTender). Without it, Tender keeps its own reducer, as before. */ tender?: ReturnType<typeof useTender> };

/** The tender pane with its own reducer, opened on the method `startTender` chose. Renders nothing outside the tender stage. */
export function Tender({ sale, methods, ledger, back, backRequest, confirmVoid, beforeVoid, afterVoid, approveRelease, partialDriver, beforeTake, onTaken, completeOnPaid, offline, settlesLater, legNote, percentSplit, drivers, onOpenReaderSettings, pickList, physicalKeys, pinnedAction, tender }: TenderProps): JSX.Element | null {
  return sale.stage.kind === 'tender' ? <HostedPane sale={sale} method={sale.stage.method} methods={methods} ledger={ledger} back={back} backRequest={backRequest} confirmVoid={confirmVoid} beforeVoid={beforeVoid} afterVoid={afterVoid} approveRelease={approveRelease} partialDriver={partialDriver} beforeTake={beforeTake} onTaken={onTaken} completeOnPaid={completeOnPaid} offline={offline} settlesLater={settlesLater} legNote={legNote} percentSplit={percentSplit} drivers={drivers} onOpenReaderSettings={onOpenReaderSettings} pickList={pickList} physicalKeys={physicalKeys} pinnedAction={pinnedAction} tender={tender} /> : null;
}

/** @deprecated Use Tender: the pane now handles split payments. */
export function SplitTender(props: TenderProps): JSX.Element {
  return <Tender {...props} />;
}
