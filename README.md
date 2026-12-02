# Popcateum 검증자 예치 및 관리

하나의 브라우저 지갑에서 여러 validator에 **각각 32 POP**을 **한 거래**로 예치하는 정적 웹 앱이다. React / TypeScript / Vite, ethers, Noble BLS를 사용한다. 네이티브 POP를 전송하므로 ERC-20 `approve`는 필요 없다. 지갑 연결·네트워크 선택 후 예치 거래를 한 번 확인한다.

기본 설정은 **Popcateum Mainnet**이다. 지갑의 체인 ID는 `1213`, 예치 서명의 genesis fork version은 `0x909ca700`이다. 초기 예치는 PoW 상태에서 가능하며 비콘 API 연결이나 비콘 genesis 루트 없이 실행된다. 운영 키 생성과 Poprysm 실행 순서는 [운영 안내서](../gpop/popcorn/README.md)를 따른다.

| Popstar 운영 설정 | 값                                                                   |
| ----------------- | -------------------------------------------------------------------- |
| 표준 예치 계약    | `0x909ca70000000000000000000000000000000001`                         |
| 배치 예치 계약    | `0x909ca70000000000000000000000000000000002`                         |
| 설치 블록         | `8,905,000`                                                          |
| 정규 블록 해시    | `0x6daf425e50f48a5baafa733fea0742784f58e8147d72668eed8331f38e66863e` |
| 실행 RPC          | 연결한 지갑에서 선택한 Popcateum RPC                                 |

## Validator Actions

운영 genesis 후 검증한 `beaconGenesisValidatorsRoot`를 설정하고 Electra가 활성화되면 이 메뉴를 사용할 수 있다. 검증자에 등록된 출금 지갑을 연결한다. 목록은 그 출금 주소에 연결된 BLS 공개키를 표시한다. 검증자 키스토어나 니모닉을 입력할 필요가 없다.

| 작업        | 선택 및 결과                                                                                                                                                                   |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 복리형 전환 | 활성 `0x01` 검증자 하나를 선택한다. 출금 주소는 그대로 두고 유효 잔액 상한을 2,048 POP으로 바꾼다. 단방향 전환이다.                                                            |
| 추가 예치   | 출금 지갑을 연결하고 활성 `0x02` 검증자와 금액을 선택한다. 최소 1 POP, 소수점 9자리까지 지원한다. 지갑에서 예치 컨트랙트의 `deposit()`으로 원금을 보내며 가스비가 별도로 든다. |
| 부분 출금   | 활성 `0x02` 검증자에서 받을 POP을 입력한다. 최소 활성 잔액과 대기 중인 출금을 제외한 범위에서 최대 소수점 9자리까지 지원한다.                                                  |
| 전액 출금   | 검증자 하나를 선택하고 영구 종료를 확인한다. 거래에 보내는 금액은 프로토콜 요청 수수료이고 실제 잔액은 종료·출금 대기 후 등록 지갑으로 지급된다.                               |
| 검증자 통합 | 같은 출금 지갑이 관리하는 활성 `0x02` 대상 하나와 보내는 검증자들을 선택한다. 보내는 검증자는 종료된다. 각 공개키에 대해 수수료와 대상을 검토하고 지갑에서 개별 서명한다.      |

추가 예치는 비콘의 현재 출금 자격과 최종 확정된 레지스트리의 기존 공개키를 확인한 뒤, 입력 금액으로 SSZ 예치 데이터 루트를 계산한다. 기존 검증자에 대한 Electra 추가 예치에는 새 BLS 서명이 필요 없어 무한원 인코딩을 사용한다. 신규 등록은 기존의 32 POP 서명 검증 경로를 사용한다. 실행 거래가 확인되면 예치 이벤트를 대조하며, 검증자 잔액은 비콘 예치 대기열에서 처리된 뒤 반영된다. 대기 중에는 동일 금액을 다시 보낼 필요가 없다.

메인 화면의 새로고침은 읽기 전용이다. 서명 직전 비콘 상태, Popcateum 체인 이력, 활성 기간, 출금·통합 대기열, 계약 코드와 현재 수수료를 다시 검사한다. Fulu 리허설처럼 통합 한도가 0 POP이면 통합 요청을 차단한다. 지갑 거래 확인과 비콘 체인의 상태 변경 사이에는 지연이 있다. 지갑이 해시를 반환하기 전에 끊겼다면 같은 계정으로 다시 연결해 요청 내역에서 거래 해시를 대조한다. 전송된 거래가 없는 것을 지갑에서 확인한 경우에만 미전송 기록을 해제한다.

### 비콘 API 연결

기본 `beaconApiUrl`은 같은 출처의 `/beacon-api`다. Vite 개발·프리뷰 서버는 관리 화면이 사용하는 GET 경로만 Poprysm의 `http://127.0.0.1:33500`으로 전달한다. 리허설용 서버는 실행 시 `BEACON_REST_URL`로 비콘 주소를 지정한다. 정적 호스팅 시에는 웹 서버에 같은 읽기 전용 프록시를 두거나 CORS가 허용된 Beacon REST의 HTTPS 기본 주소를 `beaconApiUrl`에 지정한다. Engine API/JWT는 웹 앱에 사용하지 않는다. `beaconGenesisValidatorsRoot`는 `GET /eth/v1/beacon/genesis`의 `data.genesis_validators_root`를 사용한다. 기존 설정 생성 명령에도 `--beacon-api`, `--beacon-genesis-root`를 전달할 수 있다.

## 로컬 실행

Node.js 22.12 이상이 필요하다.

```bash
cd /Users/elixir/dev/project/popcateum/popcateum2-dev/deposit-page
npm ci
npm run dev
```

브라우저에서 `http://127.0.0.1:5173`을 연다. MetaMask 등 EIP-1193 브라우저 지갑을 지원하며 EIP-6963으로 여러 확장 지갑을 선택할 수 있다. WalletConnect/모바일 지갑 앱 연결은 이번 범위에 포함하지 않는다. 화면은 모바일 크기도 지원한다.

## 운영 설정

`public/network.json`을 그대로 사용하거나 아래 명령으로 생성한다. 예치 이력, 잔액, 가스, 거래 영수증은 연결된 지갑의 RPC를 통해 조회한다. 방문자 기기에서 실행 노드를 구동할 필요가 없다.

```bash
npm run config -- --network popstar
```

`--network popstar`는 [메인넷 계약과 포크 값](src/lib/popstar.json)을 사용한다. 지갑 연결 시 Popstar 블록 해시를 확인하고 예치 전에는 체인 ID, genesis, 설치 블록과 두 계약의 코드를 검증한다. 서명 직전에 계정과 체인 이력을 다시 확인한다.

선택 항목인 `--rpc URL`은 지갑에 Popcateum 네트워크가 등록되어 있지 않을 때 네트워크 추가를 제안하는 용도로 쓴다. 생략한 경우 사용자가 지갑에 네트워크를 직접 등록한 뒤 연결한다.

`--confirmations`는 거래 확정에 사용할 블록 수(기본 3), `--out`은 출력 파일 경로다. 운영 비콘 genesis가 생성된 후에는 같은 명령에 `--beacon-genesis-root`로 확인한 루트를 지정할 수 있다. 신규 예치는 이 값과 무관하다.

### 직접 배포한 리허설 계약

거래로 설치한 계약은 기존 `npm run config -- --deposit DEPOSIT_MANIFEST --batch BATCH_MANIFEST --rpc URL --fork-version VERSION --out FILE` 형식을 사용한다. 두 manifest는 `phase: verified`여야 하며 페이지가 실제 배포 영수증도 검증한다. `--fork-version`을 생략하면 예치가 차단된다. 기존 리허설용 비콘 포트는 `BEACON_REST_URL=http://127.0.0.1:13500`으로 지정할 수 있다.

## 3. validator 데이터와 예치

1. 최종 Popcateum genesis fork version에 맞게 **외부의 validator 키 생성 도구**에서 키와 공개 `deposit_data*.json`을 생성한다. 페이지는 키를 생성하거나 보관하지 않는다. Ethereum mainnet 기본값으로 만든 서명을 재사용하지 않는다.
2. validator마다 서로 다른 BLS 공개키와 32 POP 예치 데이터가 필요하다. funding 지갑은 하나여도 된다. 출금 주소가 funding 지갑과 다를 수 있으므로 각각 검토한다.
3. 페이지에서 지갑 연결 후 공개 JSON을 선택한다. 1~20개 파일, 파일당 2 MB, 총 1~100개 validator를 지원한다. 각 파일은 배열이며 `pubkey`, `withdrawal_credentials`, `signature`, `deposit_data_root`, `deposit_message_root`, `amount`, `fork_version`을 포함한다. `amount`는 gwei 단위 `32000000000`이다.
4. SSZ root·BLS POP 서명·fork domain·중복 공개키·32 POP 금액을 브라우저 worker에서 검증한다. 초기에는 `0x00` BLS 또는 `0x01` 실행 출금 자격을 지원한다. `0x02`는 향후 Electra 작업에서 추가한다.
5. validator를 선택하고 **예치 내용 확인**을 누른다. 표준 계약의 전체 DepositEvent 이력(배포 블록부터 1,000블록 구간)을 조회해 기존 예치를 차단하고 잔액·gas를 계산한다. RPC에 로그 조회 기능과 이력이 있어야 한다. 실패 시 검사를 생략하지 않는다.
6. 출금 대상과 키 소유권을 확인한 뒤 **지갑에서 한 번에 예치**한다. N개면 `32 × N POP + gas`이며 계약이 각 validator에 32 POP을 전달한다. 가스 한도는 추정값에 20% 여유를 주며 블록 한도 90%를 넘으면 validator 수를 줄이도록 안내한다.
7. **거래 결과 확인**으로 정규 receipt·확인 블록 수·모든 예치 이벤트를 확인한다. 거래 성공은 비콘 활성화와 별개다. 비콘의 genesis 조건, 예치 처리 지연·활성화 대기열, validator client 키 설정을 별도로 충족해야 한다.

BatchDeposit은 한 호출의 전부가 성공하거나 전부 revert된다. 실패한 거래의 gas는 소비될 수 있다. **계약의 중복 차단은 해당 BatchDeposit을 거친 공개키에 한정된다.** 표준 계약은 직접 추가 예치를 허용하므로 페이지가 직접 예치 이력도 확인하지만, 다른 곳에서 동시에 전송된 직접 예치까지 원자적으로 방지하지는 못한다. 같은 키를 여러 페이지/도구에서 동시에 예치하지 않는다.

예치금은 BatchDeposit에 남지 않고 표준 계약으로 전달된다. 두 계약 모두 임의 환불 기능이 없다. 출금은 비콘 체인과 이후 출금 하드포크 규칙을 따른다.

## 4. 거래 복구와 정적 배포

전송 요청 **전에** 브라우저 localStorage에 공개 예치 데이터를 기록하고 해시를 받으면 추가 저장한다. 같은 origin의 다른 탭은 Web Locks로 전송을 직렬화한다. 새로고침 후 같은 지갑을 연결하면 가장 최근 거래가 복구된다. 기록에는 개인키가 없으며 공개키·출금 자격·서명·계정·해시가 있다. 완료 기록은 다음 거래 전에 **기록 저장**으로 내려받을 수 있다.

- 미확인 거래가 있으면 신규 전송을 차단한다. 지갑의 명시적인 사용자 거절(`4001`)에만 해당 요청 기록을 제거한다.
- 전송 응답이 사라졌다면 지갑의 활동 기록에서 거래 해시를 찾아 입력한다. 원 요청의 sender·target·value·calldata와 일치하는 거래만 인정한다. 취소 거래나 다른 calldata는 예치 성공으로 인정하지 않는다.
- 거래가 드롭되었거나 취소/대체되어 원 예치 receipt가 없다면 자동 재시도 기능은 없다. 운영자가 지갑의 pending nonce, 대체 거래, 표준 예치 이력까지 확인해야 한다. 확인 전 localStorage를 지우거나 다른 브라우저에서 재전송하지 않는다.
- 동일 브라우저 origin의 기록만 복구한다. 다른 장치·origin·저장소 삭제를 아우르는 전역 중복 방지 서비스는 아니다.

```bash
npm run build
npm run preview -- --port 4173
```

배포 산출물은 `dist/` 전체다. Web Locks는 HTTPS 또는 localhost에서 사용한다. 새 지갑에 네트워크 추가를 제안하려면 사용자가 접근할 수 있는 HTTPS 실행 RPC를 설정한다.

배포 후 설정만 바꿀 경우 `dist/network.json`을 바꾸거나 `public/network.json` 수정 후 다시 빌드한다. `network.json`은 오래 캐시하지 않도록 제공한다. 라이브러리는 로컬 번들에 포함되며 외부 CDN 스크립트·폰트를 사용하지 않는다.

## 검증 / 개발

```bash
npm run contracts:check
npm test
npx playwright install chromium
npm run test:e2e
npm run build
npm audit

cd ../go-popcateum
GPOP_BINARY="$PWD/build/bin/gpop" GOTOOLCHAIN=go1.20.14 \
  go test ./contracts/deposit ./contracts/batch ./cmd/depositctl -count=1
```

Go 테스트는 Berlin/London에서 atomic rollback·금액·중복·immutable runtime을 검증하고, 별도 임시 PoW 체인에서 두 계약 배포·manifest 재검증을 수행한다. BLS 테스트는 과거 외부 도구가 생성한 공개 서명도 대조한다. Playwright는 지갑과 RPC를 모의해 화면·단일 거래·잘못된 코드/중복 차단·응답 유실 복구를 확인한다. 실제 mainnet 지갑/비콘 활성화까지 검증했다는 뜻은 아니다.

Solidity 소스를 변경한 경우 `npm run contracts:build`로 Go와 웹의 산출물을 함께 재생성한다. solc 0.8.19, optimizer 200, EVM London으로 고정했으며 Shanghai `PUSH0`를 요구하지 않는다. 웹/Go를 같은 산출물로 빌드한다. 테스트용 fork·공개 데이터는 운영 설정으로 사용하지 않는다.
