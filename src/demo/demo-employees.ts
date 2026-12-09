import type {Employee} from "../employees/employee.types.js";

/**
 * Guest-mode demo: 30 fictitious employees around Recife.
 *
 * Privacy: every coordinate is a PUBLIC place (stations, squares, parks, beaches,
 * malls, terminals, public buildings, a stadium), never a home. Names are
 * invented and phones use the reserved-looking (81) 99000-00XX pattern.
 *
 * Coordinates were geocoded ONCE with the production LocationIQ key (2026-12-08,
 * 1 req/s) and are stored here; the demo is never geocoded at runtime. Distances
 * in the comments are straight-line from the company (Prazeres, Jaboatão dos
 * Guararapes: company.config.ts), which is where every car starts.
 *
 * Layout: tight clusters (300 m to 1.5 km apart) that should share a car, plus
 * isolated people from 15 to 38 km away, so the optimizer has real decisions.
 *
 * The guest screen defaults to the ECONOMIC profile: 9 cars, all accepted,
 * ~R$ 322 estimated (see demo-expected-result.test.ts for the three profiles).
 *
 * Expected result with the NORMAL profile and the real LocationIQ road matrix
 * (3 Matrix requests, ~2-3 s; regression-tested offline in
 * demo-expected-result.test.ts with the recorded matrix):
 *
 *   car  people                                         status
 *   1    Prazeres x3 + Shopping Guararapes              accepted (max detour 4 min)
 *   2    Piedade x2 + Candeias x2                       accepted (6 min)
 *   3    Geraldão + Boa Viagem x3                       accepted (12 min)
 *   4    Imbiribeira x2 + UFPE + Ricardo Brennand       accepted (8 min)
 *   5    Jaqueira + Casa Forte + Várzea + Arena PE      REJECTED (20 min > 15 min limit)
 *   6    Casa Amarela + Camaragibe                      accepted (8 min)
 *   7    Cabo de Santo Agostinho x4                     accepted (6 min)
 *   8    Moreno                                         alone (32 min drive)
 *   9    Olinda + Janga (Paulista)                      accepted (1 min)
 *   10   Porto de Galinhas                              alone (43 min, 46 km)
 *
 * Every employee keeps at least 50 m from every other one (distinct markers).
 */
export const DEMO_EMPLOYEES: readonly Employee[] = [
  {id: "demo-01", name: "Lucas Almeida", phone: "(81) 99000-0001", address: "Estação Prazeres (Terminal Integrado), Prazeres, Jaboatão dos Guararapes - PE", latitude: -8.1611032, longitude: -34.9267699}, // 2.1 km
  {id: "demo-02", name: "Mariana Costa", phone: "(81) 99000-0002", address: "Mercado Velho de Prazeres, Prazeres, Jaboatão dos Guararapes - PE", latitude: -8.162615, longitude: -34.924961}, // 2.2 km
  {id: "demo-03", name: "Gabriel Santos", phone: "(81) 99000-0003", address: "Avenida Barreto de Menezes, Cajueiro Seco, Jaboatão dos Guararapes - PE", latitude: -8.1654932, longitude: -34.9224586}, // 2.4 km
  {id: "demo-04", name: "Ana Beatriz Lima", phone: "(81) 99000-0004", address: "Praça de Massangana, Piedade, Jaboatão dos Guararapes - PE", latitude: -8.1576313, longitude: -34.9154759}, // 3.4 km
  {id: "demo-05", name: "Rafael Nunes", phone: "(81) 99000-0005", address: "Shopping Guararapes, Piedade, Jaboatão dos Guararapes - PE", latitude: -8.1668855, longitude: -34.9168227}, // 3.0 km
  {id: "demo-06", name: "Juliana Ferreira", phone: "(81) 99000-0006", address: "Praia de Piedade, Piedade, Jaboatão dos Guararapes - PE", latitude: -8.1734286, longitude: -34.9153895}, // 3.2 km
  {id: "demo-07", name: "Thiago Rodrigues", phone: "(81) 99000-0007", address: "Praça da Rotatória, Candeias, Jaboatão dos Guararapes - PE", latitude: -8.2029736, longitude: -34.9257751}, // 4.4 km
  {id: "demo-08", name: "Camila Araújo", phone: "(81) 99000-0008", address: "Praia de Candeias, Candeias, Jaboatão dos Guararapes - PE", latitude: -8.2038254, longitude: -34.9165321}, // 5.0 km
  {id: "demo-09", name: "Pedro Oliveira", phone: "(81) 99000-0009", address: "Parque Dona Lindu, Boa Viagem, Recife - PE", latitude: -8.1414379, longitude: -34.903795}, // 5.3 km
  {id: "demo-10", name: "Larissa Melo", phone: "(81) 99000-0010", address: "Praça de Boa Viagem, Avenida Conselheiro Aguiar, Boa Viagem, Recife - PE", latitude: -8.1317036, longitude: -34.9013821}, // 6.2 km
  {id: "demo-11", name: "Bruno Ferreira", phone: "(81) 99000-0011", address: "Shopping Recife, Rua Padre Carapuceiro, Boa Viagem, Recife - PE", latitude: -8.1190199, longitude: -34.9048827}, // 6.9 km
  {id: "demo-12", name: "Fernanda Rocha", phone: "(81) 99000-0012", address: "Ginásio Geraldão, Avenida Mascarenhas de Morais, Imbiribeira, Recife - PE", latitude: -8.117458, longitude: -34.912699}, // 6.6 km
  {id: "demo-13", name: "João Henrique", phone: "(81) 99000-0013", address: "Estação Imbiribeira, Rua Doutor Valdir Pessoa, Imbiribeira, Recife - PE", latitude: -8.090517, longitude: -34.907617}, // 9.5 km
  {id: "demo-14", name: "Patrícia Gomes", phone: "(81) 99000-0014", address: "Lagoa do Araçá, Imbiribeira, Recife - PE", latitude: -8.094798, longitude: -34.91375}, // 8.8 km
  {id: "demo-15", name: "Daniel Souza", phone: "(81) 99000-0015", address: "Estação Cabo, Centro, Cabo de Santo Agostinho - PE", latitude: -8.286574, longitude: -35.0365603}, // 16.7 km
  {id: "demo-16", name: "Letícia Barbosa", phone: "(81) 99000-0016", address: "Centro Administrativo Municipal, Centro, Cabo de Santo Agostinho - PE", latitude: -8.2864318, longitude: -35.0326652}, // 16.4 km
  {id: "demo-17", name: "Matheus Silva", phone: "(81) 99000-0017", address: "Terminal Integrado do Cabo, Centro, Cabo de Santo Agostinho - PE", latitude: -8.284556, longitude: -35.032391}, // 16.2 km
  {id: "demo-18", name: "Aline Cavalcanti", phone: "(81) 99000-0018", address: "Hospital Mendo Sampaio, Avenida Presidente Getúlio Vargas, Cabo de Santo Agostinho - PE", latitude: -8.2928111, longitude: -35.0483896}, // 18.0 km
  {id: "demo-19", name: "Felipe Martins", phone: "(81) 99000-0019", address: "UFPE, Avenida Professor Moraes Rego, Cidade Universitária, Recife - PE", latitude: -8.0524236, longitude: -34.9510615}, // 12.9 km
  {id: "demo-20", name: "Beatriz Moura", phone: "(81) 99000-0020", address: "Praça da Várzea, Várzea, Recife - PE", latitude: -8.0488112, longitude: -34.9594073}, // 13.3 km
  {id: "demo-21", name: "André Lima", phone: "(81) 99000-0021", address: "Instituto Ricardo Brennand, Várzea, Recife - PE", latitude: -8.0615395, longitude: -34.970984}, // 12.2 km
  {id: "demo-22", name: "Renata Pires", phone: "(81) 99000-0022", address: "Mercado de Casa Amarela, Estrada do Arraial, Casa Amarela, Recife - PE", latitude: -8.0267219, longitude: -34.9180477}, // 16.0 km
  {id: "demo-23", name: "Vinícius Carvalho", phone: "(81) 99000-0023", address: "Praça de Casa Forte, Casa Forte, Recife - PE", latitude: -8.0338892, longitude: -34.9189342}, // 15.2 km
  {id: "demo-24", name: "Carolina Duarte", phone: "(81) 99000-0024", address: "Parque da Jaqueira, Jaqueira, Recife - PE", latitude: -8.0369217, longitude: -34.904772}, // 15.2 km
  {id: "demo-25", name: "Diego Monteiro", phone: "(81) 99000-0025", address: "Rua da Esperança, Vila de Porto de Galinhas, Ipojuca - PE", latitude: -8.5047336, longitude: -35.0073516}, // 38.1 km
  {id: "demo-26", name: "Isabela Freitas", phone: "(81) 99000-0026", address: "Praça do Carmo, Carmo, Olinda - PE", latitude: -8.0170337, longitude: -34.8483559}, // 19.8 km
  {id: "demo-27", name: "Gustavo Ribeiro", phone: "(81) 99000-0027", address: "Praia do Janga, Janga, Paulista - PE", latitude: -7.9413097, longitude: -34.8306572}, // 28.1 km
  {id: "demo-28", name: "Natália Batista", phone: "(81) 99000-0028", address: "Terminal Integrado de Camaragibe, Camaragibe - PE", latitude: -8.0251979, longitude: -34.9961768}, // 16.9 km
  {id: "demo-29", name: "Eduardo Teixeira", phone: "(81) 99000-0029", address: "Igreja Matriz de Moreno, Centro, Moreno - PE", latitude: -8.1175675, longitude: -35.0992286}, // 18.0 km
  {id: "demo-30", name: "Priscila Andrade", phone: "(81) 99000-0030", address: "Arena de Pernambuco, São Lourenço da Mata - PE", latitude: -8.0458769, longitude: -35.0105198}, // 15.4 km
];

export const DEMO_EMPLOYEE_IDS = new Set(DEMO_EMPLOYEES.map((employee) => employee.id));
