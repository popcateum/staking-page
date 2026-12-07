export const actionsCopy = {
  en: {
    heading: "Validator actions",
    taskMenu: "Validator operations",
    withdraw: "Withdraw funds",
    destination: "Target validator (0x02)",
    chooseTarget: "Select a target",
    source: "Source validator",
    selectEligible: "Select all validators that meet the age requirement",
    selectUpgrades: "Select all eligible validators",
    clearSelection: "Clear selection",
    upgradeSelection: (n: number) => `Validators to switch (${n} selected)`,
    noUpgrade:
      "This wallet has no active 0x01 validators available to switch. Check the request history for earlier submissions.",
    chooseUpgrade: "Select the validators you want to switch to 0x02.",
    checkHistory: "Request already submitted",
    totalRequestFees: "Total request fees at the quoted rate",
    perRequestFee: "Fee per validator",
    signingMethod: "How to submit",
    singleTx: "One on-chain transaction",
    walletBatch: "Wallet batch approval",
    individual: "One transaction per validator",
    singleAvailable:
      "Your withdrawal account calls the request contract once per key in one transaction. The account pays the request fees and gas.",
    singleUnavailable:
      "This withdrawal account has no compatible batch executor on Popcateum. Select another submission method to continue.",
    walletRecipient: "Transaction recipient (withdrawal account)",
    groupSize: (n: number) => `${n} validators`,
    atomicReview:
      "The wallet accepts all selected keys in one request. Your wallet determines how many on-chain transactions it uses.",
    sequentialReview:
      "Your wallet will ask you to sign once per validator. If you decline a signature, the sequence stops and the remaining keys stay selected.",
    batchId: "Wallet batch ID",
    topUpValidator: "Validator to top up",
    chooseValidator: "Select a validator",
    topUpAmount: "Top-up amount (POP)",
    partialAmount: "Partial withdrawal amount (POP)",
    noOwnedValidators:
      "No validators have withdrawal credentials for this wallet.",
    review: "Review request",
    reviewTitle: "Review the request before signing",
    depositKey: "Validator public key",
    sourceKey: "Source public key",
    targetKey: "Target public key",
    withdrawalWallet: "Withdrawal wallet",
    withdrawAmount: "Withdrawal amount",
    fullBalance: "Full balance · exit validator",
    depositContract: "Deposit contract",
    requestContract: "Request contract",
    transactionValue: "Transaction value",
    confirmExit:
      "I have checked the withdrawal address and confirm this validator will exit permanently.",
    confirmTopUp:
      "I have checked the target validator’s public key and the amount of POP to send.",
    confirmRequest: "I have checked the public keys, request details, and fee.",
    cancel: "Cancel",
    awaitingWallet: "Waiting for wallet…",
    sign: "Sign request in wallet",
    networkState: "Network status",
    disconnected: "Awaiting connection",
    walletValidators: "Validators for this wallet",
    currentEpoch: "Current epoch",
    totalBalance: "Total active effective balance",
    churnLimit: "Consolidation limit per epoch",
    refreshing: "Refreshing…",
    refresh: "Refresh status",
    history: "Request history in this browser",
    checkStatus: "Check transaction status",
    historyHint:
      "After the execution transaction is confirmed, the beacon chain processes the request separately. Check the validator’s status before submitting another request.",
    walletHash: "Wallet transaction hash",
    checkHash: "Verify transaction hash",
    confirmNotSent:
      "Have you checked in your wallet that this request was never sent?",
    clearRecord: "Clear unsent request",
    connectHint: "Connect your withdrawal wallet and refresh the beacon state.",
    noCompounding:
      "This wallet has no active 0x02 validators. Refresh after the switch to compounding takes effect.",
    chooseTopUp: "Select a validator to top up.",
    chooseSource: "Select a source validator.",
    churnHint: (churn: string, minimum: string) =>
      `The consolidation limit is ${churn} POP per epoch. It must exceed ${minimum} POP to consolidate different validators.`,
    topUpHint: (balance: string) =>
      `Current balance: ${balance} POP · Minimum deposit: 1 POP · Maximum reward-earning balance: 2,048 POP`,
    availableHint: (available: string) =>
      `Available after the minimum balance and pending withdrawals: ${available} POP`,
    withdrawalTiming: (age: bigint, delay: bigint) =>
      `You can request a withdrawal ${age} ${age === 1n ? "epoch" : "epochs"} after activation. Payouts are processed in order, at least ${delay} ${delay === 1n ? "epoch" : "epochs"} after the assigned epoch.`,
    remaining: (n: number) =>
      `${n} ${n === 1 ? "request" : "requests"} remaining`,
    topUpValue: (amount: string) => `${amount} POP deposit, plus network gas`,
    requestFee: (fee: bigint) => `${fee} wei request fee, plus network gas`,
    validatorCount: (n: number) => String(n),
    titles: {
      upgrade: "Switch to compounding",
      topup: "Top up",
      partial: "Partial withdrawal",
      exit: "Full withdrawal",
      consolidate: "Consolidate validators",
    },
    descriptions: {
      upgrade:
        "Select one or more active 0x01 validators for this withdrawal wallet. Each switches permanently to 0x02 and can earn rewards on up to 2,048 POP.",
      topup:
        "Add POP to an existing compounding validator. Your withdrawal wallet sends the funds to the deposit contract. The balance updates after the beacon chain processes the deposit queue.",
      partial:
        "Withdraw POP from a 0x02 validator to its registered withdrawal wallet while keeping the minimum active balance.",
      exit: "Exit the validator and receive its full balance in the registered withdrawal wallet. Keep the validator running until its exit epoch.",
      consolidate:
        "Combine validators owned by the same withdrawal wallet into one active 0x02 validator. Each source validator exits. Sign one request per source public key.",
    },
    statuses: {
      unknown: "Check in your wallet whether the request was sent",
      pending: "Awaiting transaction confirmation",
      included: "Execution transaction confirmed",
      reverted: "Transaction failed",
    },
  },
  ko: {
    heading: "검증자 관리",
    taskMenu: "검증자 작업",
    withdraw: "자금 출금",
    destination: "받는 검증자 (0x02)",
    chooseTarget: "대상 선택",
    source: "보내는 검증자",
    selectEligible: "기간 조건을 충족한 검증자 모두 선택",
    selectUpgrades: "전환 가능한 검증자 전체 선택",
    clearSelection: "선택 해제",
    upgradeSelection: (n: number) => `전환할 검증자 (선택 ${n}개)`,
    noUpgrade:
      "이 출금 지갑에서 전환할 수 있는 활성 0x01 검증자가 없습니다. 이미 제출한 요청은 요청 내역에서 확인하세요.",
    chooseUpgrade: "0x02로 전환할 검증자를 선택하세요.",
    checkHistory: "이미 요청함",
    totalRequestFees: "현재 요율 기준 총 요청 수수료",
    perRequestFee: "검증자당 요청 수수료",
    signingMethod: "전송 방식",
    singleTx: "온체인 거래 한 건",
    walletBatch: "지갑 일괄 승인",
    individual: "검증자별 개별 거래",
    singleAvailable:
      "출금 계정이 거래 한 건 안에서 공개키마다 요청 컨트랙트를 호출합니다. 요청 수수료와 가스비는 이 계정에서 지불합니다.",
    singleUnavailable:
      "이 출금 계정에는 Popcateum에서 여러 요청을 실행할 수 있는 호환 위임이 없습니다. 계속하려면 다른 전송 방식을 선택하세요.",
    walletRecipient: "거래 수신 주소 (출금 계정)",
    groupSize: (n: number) => `검증자 ${n}개`,
    atomicReview:
      "선택한 검증자를 지갑 요청 하나로 승인합니다. 온체인 거래 건수는 지갑이 결정합니다.",
    sequentialReview:
      "이 지갑은 검증자마다 서명을 요청합니다. 중간에 거절하면 전송을 멈추고 남은 검증자의 선택을 유지합니다.",
    batchId: "지갑 일괄 요청 ID",
    topUpValidator: "추가 예치할 검증자",
    chooseValidator: "검증자 선택",
    topUpAmount: "추가 예치액 (POP)",
    partialAmount: "부분 출금액 (POP)",
    noOwnedValidators: "이 지갑에 등록된 출금 자격을 가진 검증자가 없습니다.",
    review: "요청 검토",
    reviewTitle: "서명할 요청 확인",
    depositKey: "예치 대상 공개키",
    sourceKey: "보내는 공개키",
    targetKey: "받는 공개키",
    withdrawalWallet: "출금 지갑",
    withdrawAmount: "출금 금액",
    fullBalance: "전액 · 검증 종료",
    depositContract: "예치 컨트랙트",
    requestContract: "요청 컨트랙트",
    transactionValue: "거래에 보내는 금액",
    confirmExit: "이 검증자의 영구 종료와 출금 주소를 확인했습니다.",
    confirmTopUp: "대상 검증자의 공개키와 보낼 POP 금액을 확인했습니다.",
    confirmRequest: "공개키·요청 내용·수수료를 확인했습니다.",
    cancel: "취소",
    awaitingWallet: "지갑 확인 중…",
    sign: "지갑에서 요청 서명",
    networkState: "네트워크 상태",
    disconnected: "연결 대기",
    walletValidators: "연결 지갑의 검증자",
    currentEpoch: "현재 에폭",
    totalBalance: "전체 활성 유효 잔액",
    churnLimit: "에폭당 통합 한도",
    refreshing: "조회 중…",
    refresh: "상태 새로고침",
    history: "이 브라우저의 요청 내역",
    checkStatus: "거래 상태 확인",
    historyHint:
      "실행 거래가 확인된 후 비콘 체인이 요청을 별도로 처리합니다. 재요청 전 검증자 상태를 확인하세요.",
    walletHash: "지갑 거래 해시",
    checkHash: "거래 해시 확인",
    confirmNotSent: "지갑에서 해당 요청이 전송되지 않은 것을 확인했습니까?",
    clearRecord: "미전송 확인 후 기록 해제",
    connectHint: "출금 지갑을 연결하고 비콘 상태를 조회하세요.",
    noCompounding:
      "연결한 출금 지갑에 활성 0x02 검증자가 없습니다. 복리형 전환이 반영된 후 새로고침하세요.",
    chooseTopUp: "추가 예치할 검증자를 선택하세요.",
    chooseSource: "보내는 검증자를 선택하세요.",
    churnHint: (churn: string, minimum: string) =>
      `현재 통합 한도는 에폭당 ${churn} POP입니다. ${minimum} POP을 초과해야 서로 다른 검증자를 통합할 수 있습니다.`,
    topUpHint: (balance: string) =>
      `현재 잔액 ${balance} POP · 최소 예치 1 POP · 보상 계산 상한 2,048 POP`,
    availableHint: (available: string) =>
      `최소 잔액·대기 금액 제외 ${available} POP`,
    withdrawalTiming: (age: bigint, delay: bigint) =>
      `활성화 후 ${age}에폭부터 요청 가능하며, 지급은 배정된 에폭에서 최소 ${delay}에폭이 지난 뒤 순서대로 진행됩니다.`,
    remaining: (n: number) => `남은 요청 ${n}건`,
    topUpValue: (amount: string) =>
      `${amount} POP · 추가 예치 원금, 네트워크 가스비 별도`,
    requestFee: (fee: bigint) =>
      `${fee} wei · 요청 수수료, 네트워크 가스비 별도`,
    validatorCount: (n: number) => `${n}개`,
    titles: {
      upgrade: "복리형 전환",
      topup: "추가 예치",
      partial: "부분 출금",
      exit: "전액 출금",
      consolidate: "검증자 통합",
    },
    descriptions: {
      upgrade:
        "같은 출금 지갑의 활성 0x01 검증자를 여러 개 선택할 수 있습니다. 각 키는 0x02로 영구 전환되며 최대 2,048 POP까지 보상에 반영됩니다.",
      topup:
        "기존 복리형 검증자에 POP을 추가합니다. 출금 지갑에서 예치 컨트랙트로 전송하며 비콘 예치 대기열 처리 후 잔액에 반영됩니다.",
      partial:
        "0x02 검증자에서 최소 활성 잔액을 남기고 등록된 출금 지갑으로 POP을 받습니다.",
      exit: "검증자를 종료하고 잔액 전부를 등록된 출금 지갑으로 받습니다. 종료 에폭까지 검증자를 계속 실행하세요.",
      consolidate:
        "같은 출금 지갑의 여러 검증자를 활성 0x02 검증자 하나로 모읍니다. 보내는 검증자는 종료되며 각 공개키마다 한 건씩 서명합니다.",
    },
    statuses: {
      unknown: "지갑에서 전송 여부 확인 필요",
      pending: "거래 확인 대기",
      included: "실행 거래 확인",
      reverted: "거래 실패",
    },
  },
};
